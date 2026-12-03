import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAll } from '@/lib/supabase/paging';
import { loadCosting } from '@/lib/costing/context';
import { getWeek } from '@/lib/pnl/freeze';
import { addDays, type SalesCategory, type SoldItem } from '@/core/costing';
import { countsInFoodCost } from '@/core/categories';
import { Decimal, parseAmount } from '@/core/decimal';
import { buildRecap, PRICE_BASELINE_DAYS, SUPPLIER_WINDOW_DAYS, USAGE_WINDOW_DAYS, type Recap } from '@/core/recap';
import type { SupplierPrice } from '@/core/insights';

type Db = SupabaseClient<Database>;

/**
 * The recap for a finished week (all locations). Stored once its P&L week is frozen (the day after the week ends,
 * leaving time for late sales imports), so from then on the Overview shows exactly what was worked out; a week without
 * sales is never stored. Before that (e.g. the Monday email) it is worked out from the data at that moment.
 * `supabase` is the signed-in user's client (row-level security applies), or the admin client in the email job,
 * which only ever passes an org id it looked up itself.
 */
export async function getRecap(supabase: Db, orgId: string, weekStart: string, userId: string | null): Promise<Recap> {
  const { data: stored } = await supabase.from('weekly_recaps').select('data').eq('org_id', orgId).eq('week_start', weekStart).maybeSingle();
  if (stored) return stored.data as unknown as Recap;
  const { recap, frozen } = await computeRecap(supabase, orgId, weekStart, userId);
  if (recap.hasSales && frozen) {
    await adminClient().from('weekly_recaps').upsert(
      { org_id: orgId, week_start: weekStart, data: recap as unknown as never },
      { onConflict: 'org_id,week_start', ignoreDuplicates: true },
    );
  }
  return recap;
}

export const toSold = (rows: { menu_item_id: string | null; item_name: string; quantity: unknown; net_sales: unknown; sales_category: string | null }[]): SoldItem[] =>
  rows.map((r) => ({
    menuItemId: r.menu_item_id, itemName: r.item_name,
    quantity: parseAmount(r.quantity as string) ?? new Decimal(0), netSales: parseAmount(r.net_sales as string) ?? new Decimal(0),
    category: (r.sales_category === 'alcohol' || r.sales_category === 'not_sales' ? r.sales_category : 'food') as SalesCategory,
  }));

async function computeRecap(supabase: Db, orgId: string, weekStart: string, userId: string | null): Promise<{ recap: Recap; frozen: boolean }> {
  const weekEnd = addDays(weekStart, 6);
  const windowStart = addDays(weekEnd, -(USAGE_WINDOW_DAYS - 1));
  const salesFor = (from: string) => fetchAll((a, b) => supabase.rpc('sales_by_item', { p_org: orgId, p_from: from, p_to: weekEnd }).range(a, b));
  const [week, { data: org }, costing, weekSales, windowSales, ongoing, lines, pricesThen, fryers, stockOut, supplierLines] = await Promise.all([
    getWeek(supabase, orgId, weekStart, null, userId),
    supabase.from('organizations').select('target_food_cost_pct').eq('id', orgId).single(),
    loadCosting(supabase, orgId, weekEnd),
    salesFor(weekStart),
    salesFor(windowStart),
    fetchAll((a, b) => supabase.from('ongoing_usage').select('ingredient_id, quantity, unit').eq('org_id', orgId).eq('active', true).order('id').range(a, b)),
    fetchAll((a, b) => supabase.from('invoice_lines').select('id, ingredient_id, category, line_total::text, invoices!inner(status, invoice_date)')
      .eq('org_id', orgId).in('kind', ['product', 'credit']).not('ingredient_id', 'is', null) // credits count, as in the P&L
      .eq('invoices.status', 'approved').gte('invoices.invoice_date', windowStart).lte('invoices.invoice_date', weekEnd)
      .order('id').range(a, b)),
    fetchAll((a, b) => supabase.rpc('ingredient_prices_as_of', { p_org: orgId, p_date: addDays(weekEnd, -PRICE_BASELINE_DAYS) }).order('ingredient_id').range(a, b)),
    fetchAll((a, b) => supabase.from('equipment').select('id, oil_ingredient_id').eq('org_id', orgId).not('oil_ingredient_id', 'is', null).order('id').range(a, b)),
    fetchAll((a, b) => supabase.rpc('stock_out_valued', { p_org: orgId, p_from: windowStart, p_to: weekEnd }).range(a, b)),
    fetchAll((a, b) => supabase.from('invoice_lines').select('id, ingredient_id, position, cost_per_base::text, invoices!inner(invoice_date, approved_at, supplier_name, status)')
      .eq('org_id', orgId).eq('kind', 'product').not('ingredient_id', 'is', null).not('cost_per_base', 'is', null)
      .eq('invoices.status', 'approved').gte('invoices.invoice_date', addDays(weekEnd, -(SUPPLIER_WINDOW_DAYS - 1))).lte('invoices.invoice_date', weekEnd)
      .order('id').range(a, b)),
  ]);

  const windowPurchases = new Map<string, Decimal>();
  for (const l of lines) {
    const total = parseAmount(l.line_total);
    if (!l.ingredient_id || !total || !countsInFoodCost(l.category)) continue;
    windowPurchases.set(l.ingredient_id, (windowPurchases.get(l.ingredient_id) ?? new Decimal(0)).plus(total));
  }
  // Stock sold or moved out wasn't used in this kitchen's dishes: take it off what was bought (food only, priced only).
  for (const o of stockOut) {
    const v = parseAmount(o.value);
    if (!v || o.not_food || !countsInFoodCost(o.category) || !windowPurchases.has(o.ingredient_id)) continue;
    windowPurchases.set(o.ingredient_id, windowPurchases.get(o.ingredient_id)!.minus(v));
  }
  // Latest price per supplier for each item (same order as the price lookups: date, approval, line position).
  type SL = { ingredient_id: string | null; position: number; cost_per_base: string | null; invoices: { invoice_date: string | null; approved_at: string | null; supplier_name: string | null } | null };
  const latest = new Map<string, { row: SL; key: string[] }>();
  for (const l of supplierLines as unknown as SL[]) {
    const supplier = l.invoices?.supplier_name?.trim();
    if (!l.ingredient_id || !supplier || !l.invoices?.invoice_date) continue;
    const k = `${l.ingredient_id}|${supplier.toLowerCase()}`;
    const order = [l.invoices.invoice_date, l.invoices.approved_at ?? '', String(l.position).padStart(6, '0')];
    const prev = latest.get(k);
    if (!prev || order.join('|') > prev.key.join('|')) latest.set(k, { row: l, key: order });
  }
  const supplierPrices = new Map<string, SupplierPrice[]>();
  for (const { row } of latest.values()) {
    const cost = parseAmount(row.cost_per_base);
    if (!cost || !cost.greaterThan(0)) continue;
    supplierPrices.set(row.ingredient_id!, [...(supplierPrices.get(row.ingredient_id!) ?? []), { supplier: row.invoices!.supplier_name!.trim(), cost, date: row.invoices!.invoice_date! }]);
  }
  const then = new Map<string, Decimal>();
  for (const p of pricesThen) { const v = parseAmount(p.cost_per_base); if (v && v.greaterThan(0)) then.set(p.ingredient_id, v); }
  const w = week.data;
  const recap = buildRecap({
    weekStart,
    week: {
      foodSales: parseAmount(w.foodSales ?? w.netSales) ?? new Decimal(0), purchases: parseAmount(w.purchases) ?? new Decimal(0),
      theoretical: parseAmount(w.theoreticalCost) ?? new Decimal(0), actualPct: parseAmount(w.actualPct), theoreticalPct: parseAmount(w.theoreticalPct),
      incomplete: w.incomplete, unmatchedCount: w.unmatched.length, salesRows: w.salesRowCount,
    },
    target: parseAmount(org?.target_food_cost_pct) ?? new Decimal(30),
    ctx: costing.ctx, menu: costing.menu,
    weekSales: toSold(weekSales), windowSales: toSold(windowSales),
    ongoingWeekly: ongoing.map((o) => ({ ingredientId: o.ingredient_id, quantity: parseAmount(o.quantity) ?? new Decimal(0), unit: o.unit })),
    windowPurchases, pricesThen: then, computedAt: new Date().toISOString(),
    skipUsage: new Set(fryers.map((f) => f.oil_ingredient_id!)), // fryer oil goes by fryer changes, not recipes
    supplierPrices,
  });
  return { recap, frozen: week.frozen };
}

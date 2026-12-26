import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { Decimal, parseAmount } from '@/core/decimal';
import { addDays, computeWeek, costMenuItem, toIngredientBase, type RecipeCost, type SalesCategory } from '@/core/costing';
import { splitPurchases } from '@/core/categories';
import { splitStockOut } from '@/core/stockout';
import { loadCosting } from '@/lib/costing/context';
import { fetchAll } from '@/lib/supabase/paging';
import { isEventItemKey } from '@/core/events';

/** Stored P&L for one week. All money as exact decimal strings. */
export type WeekData = {
  /** 1 = purchases were whole invoice totals; 2 = food lines only; 3 = also food sales separated from bar/other. */
  version: 1 | 2 | 3;
  weekStart: string;
  weekEnd: string;
  computedAt: string;
  pricesAsOf: string;
  netSales: string;
  /** Version 3: food cost % is over food sales; bar sales and gift cards/merch are shown separately. */
  foodSales?: string;
  alcoholSales?: string;
  notSales?: string;
  purchases: string; // version 2: food and non-alcoholic beverage purchases only
  /** Version 2: what was bought in the week but is not food cost. */
  notInFoodCost?: { alcohol: string; nonFood: string; taxAndFees: string; unitemized: string; billed: string };
  ongoingNonFoodCost?: string;
  menuCost: string;
  ongoingCost: string;
  theoreticalCost: string;
  actualPct: string | null;
  theoreticalPct: string | null;
  invoiceCount: number;
  salesRowCount: number;
  items: { menuItemId: string; name: string; quantity: string; netSales: string; unitCost: string | null; totalCost: string | null; complete: boolean }[];
  unmatched: { itemName: string; quantity: string; netSales: string }[];
  incomplete: string[];
  ongoing: { ingredient: string; quantity: string; unit: string; cost: string | null; notFood?: boolean }[];
  purchasesBySupplier: { supplier: string; total: string; invoices: number }[];
  /** Stock sold or moved out this week, at what was paid for it; already taken out of purchases (food) and
   *  notInFoodCost (bar, non-food). Missing on weeks calculated before this existed. */
  /** Sales from event invoices this week (all categories; already inside the totals). Missing on older weeks. */
  eventSales?: string;
  stockOut?: { food: string; alcohol: string; nonFood: string; count: number; unpriced: number };
};

const s = (d: Decimal) => d.toFixed();

export async function computeWeekData(supabase: SupabaseClient<Database>, orgId: string, weekStart: string, locationId: string | null): Promise<WeekData> {
  const weekEnd = addDays(weekStart, 6);
  // Sales are summed per item in the database and every list is paged (the API returns at most 1,000 rows per request).
  const [sales, invoices, ongoingAll, { count: locationCount }, costing, stockOutAll] = await Promise.all([
    fetchAll((a, b) => supabase.rpc('sales_by_item', { p_org: orgId, p_from: weekStart, p_to: weekEnd, p_location: (locationId ?? undefined) as string }).range(a, b)),
    fetchAll((a, b) => {
      let q = supabase.from('invoices').select('id, total, supplier_name, invoice_lines(kind, category, line_total)').eq('org_id', orgId).eq('status', 'approved').gte('invoice_date', weekStart).lte('invoice_date', weekEnd);
      if (locationId) q = q.eq('location_id', locationId);
      return q.order('id').range(a, b);
    }),
    fetchAll((a, b) => supabase.from('ongoing_usage').select('ingredient_id, quantity, unit, location_id').eq('org_id', orgId).eq('active', true).order('id').range(a, b)),
    supabase.from('locations').select('id', { count: 'exact', head: true }).eq('org_id', orgId).eq('active', true),
    loadCosting(supabase, orgId, weekEnd), // prices as they were at the end of this week
    fetchAll((a, b) => supabase.rpc('stock_out_valued', { p_org: orgId, p_from: weekStart, p_to: weekEnd }).range(a, b)),
  ]);
  // Weekly usage for one location: its own rows, plus unassigned rows only when there's a single location.
  const ongoing = ongoingAll.filter((o) => !locationId || o.location_id === locationId || (!o.location_id && (locationCount ?? 1) <= 1));
  const salesRowCount = sales.reduce((n, r) => n + r.row_count, 0);

  const soldItems = sales.map((r) => ({
    menuItemId: r.menu_item_id, itemName: r.item_name, quantity: parseAmount(r.quantity) ?? new Decimal(0), netSales: parseAmount(r.net_sales) ?? new Decimal(0),
    category: (r.sales_category === 'alcohol' || r.sales_category === 'not_sales' ? r.sales_category : 'food') as SalesCategory,
    fromEvent: isEventItemKey(r.item_key),
  }));
  // Only food (and non-alcoholic beverage) lines count as food cost. Everything else is shown separately.
  const split = splitPurchases((invoices ?? []).map((i) => ({
    total: i.total,
    lines: (i.invoice_lines ?? []).map((l) => ({ kind: l.kind, category: l.category, lineTotal: l.line_total })),
  })));
  // Stock sold or moved out (e.g. cases sold to a food truck) wasn't used here: take it out at what was paid for it.
  const stockOut = splitStockOut(stockOutAll.filter((r) => !locationId || r.location_id === locationId).map((r) => ({ category: r.category, notFood: r.not_food, value: r.value })));
  const purchases = split.food.minus(stockOut.food);
  const ongoingIn = (ongoing ?? []).map((o) => ({ ingredientId: o.ingredient_id, quantity: parseAmount(o.quantity)!, unit: o.unit }));
  const w = computeWeek({ sales: soldItems, purchases, menu: costing.menu, ongoing: ongoingIn, ctx: costing.ctx });

  // Per-item detail
  const memo = new Map<string, RecipeCost>();
  const byItem = new Map<string, { name: string; qty: Decimal; net: Decimal }>();
  for (const r of soldItems) {
    if (!r.menuItemId || !costing.menu.has(r.menuItemId)) continue;
    const it = byItem.get(r.menuItemId) ?? { name: costing.menu.get(r.menuItemId)!.name, qty: new Decimal(0), net: new Decimal(0) };
    it.qty = it.qty.plus(r.quantity); it.net = it.net.plus(r.netSales);
    byItem.set(r.menuItemId, it);
  }
  const items = [...byItem.entries()].map(([id, it]) => {
    const mc = costMenuItem(costing.menu.get(id)!, costing.ctx, memo);
    return {
      menuItemId: id, name: it.name, quantity: s(it.qty), netSales: s(it.net),
      unitCost: mc.cost ? mc.cost.toFixed(4) : null, totalCost: mc.cost ? s(mc.cost.times(it.qty)) : null, complete: mc.complete,
    };
  }).sort((a, b) => Number(b.netSales) - Number(a.netSales));

  const ongoingDetail = ongoingIn.map((o) => {
    const ing = costing.ctx.ingredients.get(o.ingredientId);
    const price = costing.ctx.prices.get(o.ingredientId);
    const base = ing ? toIngredientBase(o.quantity, o.unit, ing) : null;
    const cost = ing && price && base?.ok ? base.value.times(price).dividedBy(ing.yieldPct.dividedBy(100)) : null;
    return { ingredient: ing?.name ?? 'Unknown', quantity: s(o.quantity), unit: o.unit, cost: cost ? s(cost) : null, notFood: ing?.notFood ?? false };
  });

  const bySupplier = new Map<string, { total: Decimal; invoices: number }>();
  for (const i of invoices ?? []) {
    const k = i.supplier_name ?? 'Unknown supplier';
    const v = bySupplier.get(k) ?? { total: new Decimal(0), invoices: 0 };
    v.total = v.total.plus(parseAmount(i.total) ?? 0); v.invoices++;
    bySupplier.set(k, v);
  }

  return {
    version: 3, weekStart, weekEnd, computedAt: new Date().toISOString(), pricesAsOf: weekEnd,
    netSales: s(w.netSales), foodSales: s(w.foodSales), alcoholSales: s(w.alcoholSales), notSales: s(w.notSales), purchases: s(w.purchases),
    notInFoodCost: { alcohol: s(split.alcohol.minus(stockOut.alcohol)), nonFood: s(split.nonFood.minus(stockOut.nonFood)), taxAndFees: s(split.taxAndFees), unitemized: s(split.unitemized), billed: s(split.billed) },
    ongoingNonFoodCost: s(w.ongoingNonFoodCost),
    menuCost: s(w.menuCost), ongoingCost: s(w.ongoingCost), theoreticalCost: s(w.theoreticalCost),
    // No approved invoices for the week means food purchases are unknown, not $0: never show 0% food cost.
    actualPct: invoices.length && w.actualFoodCostPct ? s(w.actualFoodCostPct) : null, theoreticalPct: w.theoreticalFoodCostPct ? s(w.theoreticalFoodCostPct) : null,
    invoiceCount: invoices.length, salesRowCount,
    items, unmatched: w.unmatchedSales.map((u) => ({ itemName: u.itemName, quantity: s(u.quantity), netSales: s(u.netSales) })),
    incomplete: w.incompleteItems, ongoing: ongoingDetail,
    purchasesBySupplier: [...bySupplier.entries()].map(([supplier, v]) => ({ supplier, total: s(v.total), invoices: v.invoices })).sort((a, b) => Number(b.total) - Number(a.total)),
    eventSales: s(w.eventSales),
    stockOut: { food: s(stockOut.food), alcohol: s(stockOut.alcohol), nonFood: s(stockOut.nonFood), count: stockOut.count, unpriced: stockOut.unpriced },
  };
}

/**
 * Latest time data for the week changed: sales imported, invoices approved, sold items matched to the menu, stock
 * going out added, changed or removed, or event invoice sales posted, changed or taken out (voided, moved).
 * Used to tell people a frozen week has newer data. Scoped to the location when one is selected.
 */
export async function latestDataChange(supabase: SupabaseClient<Database>, orgId: string, weekStart: string, locationId: string | null = null): Promise<string | null> {
  const weekEnd = addDays(weekStart, 6);
  let impQ = supabase.from('sales_imports').select('created_at').eq('org_id', orgId).lte('period_start', weekEnd).gte('period_end', weekStart);
  let invQ = supabase.from('invoices').select('approved_at').eq('org_id', orgId).eq('status', 'approved').gte('invoice_date', weekStart).lte('invoice_date', weekEnd);
  let matchQ = supabase.from('sales_lines').select('matched_at').eq('org_id', orgId).gte('sale_date', weekStart).lte('sale_date', weekEnd).not('matched_at', 'is', null);
  let outQ = supabase.from('stock_out').select('updated_at').eq('org_id', orgId).gte('out_date', weekStart).lte('out_date', weekEnd); // removed ones too
  let evQ = supabase.from('event_sales_changes').select('changed_at').eq('org_id', orgId).gte('sale_date', weekStart).lte('sale_date', weekEnd); // voided/moved too
  if (locationId) { impQ = impQ.eq('location_id', locationId); invQ = invQ.eq('location_id', locationId); matchQ = matchQ.eq('location_id', locationId); outQ = outQ.eq('location_id', locationId); evQ = evQ.eq('location_id', locationId); }
  const [{ data: imp }, { data: inv }, { data: matched }, { data: out }, { data: ev }] = await Promise.all([
    impQ.order('created_at', { ascending: false }).limit(1),
    invQ.order('approved_at', { ascending: false }).limit(1),
    matchQ.order('matched_at', { ascending: false }).limit(1),
    outQ.order('updated_at', { ascending: false }).limit(1),
    evQ.order('changed_at', { ascending: false }).limit(1),
  ]);
  const times = [imp?.[0]?.created_at, inv?.[0]?.approved_at, matched?.[0]?.matched_at, out?.[0]?.updated_at, ev?.[0]?.changed_at].filter((t): t is string => !!t);
  return times.length ? times.sort().at(-1)! : null;
}

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { fetchAll } from '@/lib/supabase/paging';
import { loadCosting } from '@/lib/costing/context';
import { localToday } from '@/lib/pnl/freeze';
import { toSold } from '@/lib/recap/load';
import { addDays } from '@/core/costing';
import { Decimal, parseAmount } from '@/core/decimal';
import { invoicePriceImpact, type PriceImpactItem } from '@/core/insights';
import { salesUsage, USAGE_WINDOW_DAYS } from '@/core/recap';
import type { Dimension } from '@/core/units';

export type InvoiceImpact = { items: (PriceImpactItem & { dimension: Dimension })[]; total: Decimal; unused: string[]; since: string };

/**
 * What the price changes on one invoice mean in dollars a month: each linked item's price vs the price paid before
 * the invoice's date, times what the last 4 weeks of dishes sold used. Null when there's nothing to say (no dated
 * invoice, no linked prices, or no sales imported in the last 4 weeks). Signed-in user's client: RLS applies.
 */
export async function invoiceImpact(supabase: SupabaseClient<Database>, orgId: string, invoiceId: string, invoiceDate: string | null): Promise<InvoiceImpact | null> {
  if (!invoiceDate) return null;
  const { data: lines } = await supabase.from('invoice_lines').select('ingredient_id, position, cost_per_base::text, ingredients(name, dimension)')
    .eq('invoice_id', invoiceId).eq('kind', 'product').not('ingredient_id', 'is', null).not('cost_per_base', 'is', null).order('position', { ascending: false });
  const linked = (lines ?? []).filter((l) => l.ingredient_id && parseAmount(l.cost_per_base)?.greaterThan(0));
  if (!linked.length) return null;
  const ids = [...new Set(linked.map((l) => l.ingredient_id!))];

  const { data: org } = await supabase.from('organizations').select('timezone').eq('id', orgId).single();
  const today = localToday(org?.timezone);
  const from = addDays(today, -(USAGE_WINDOW_DAYS - 1));
  const since = addDays(invoiceDate, -1);
  const [before, costing, sales, ongoing] = await Promise.all([
    fetchAll((a, b) => supabase.rpc('ingredient_prices_as_of', { p_org: orgId, p_date: since }).in('ingredient_id', ids).order('ingredient_id').range(a, b)),
    loadCosting(supabase, orgId, today),
    fetchAll((a, b) => supabase.rpc('sales_by_item', { p_org: orgId, p_from: from, p_to: today }).range(a, b)),
    fetchAll((a, b) => supabase.from('ongoing_usage').select('ingredient_id, quantity, unit').eq('org_id', orgId).eq('active', true).order('id').range(a, b)),
  ]);
  const usage = salesUsage(toSold(sales), costing.menu, costing.ctx,
    ongoing.map((o) => ({ ingredientId: o.ingredient_id, quantity: parseAmount(o.quantity) ?? new Decimal(0), unit: o.unit })), 4);
  if (!usage.size) return null; // no sales imported lately: usage unknown, so say nothing rather than guess

  const prev = new Map(before.flatMap((p) => { const c = parseAmount(p.cost_per_base); return c ? [[p.ingredient_id, { cost: c, date: p.invoice_date }] as const] : []; }));
  const r = invoicePriceImpact(
    linked.map((l) => ({ ingredientId: l.ingredient_id!, name: l.ingredients?.name ?? 'Item', cost: parseAmount(l.cost_per_base)! })),
    prev, usage,
  );
  if (!r.items.length && !r.unused.length) return null;
  const dim = new Map(linked.map((l) => [l.ingredient_id!, (l.ingredients?.dimension ?? 'count') as Dimension]));
  return { ...r, items: r.items.map((i) => ({ ...i, dimension: dim.get(i.ingredientId)! })), since: invoiceDate };
}

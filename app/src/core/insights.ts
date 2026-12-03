// Price insights priced on what the restaurant actually sells: an invoice's price changes in dollars a month, and
// the same item cheaper from another supplier it already buys from. Pure decimal math; usage comes from recipes x
// imported sales (core/recap.ts salesUsage), prices from approved invoices.
import { Decimal } from './decimal';

type D = Decimal;

/** Four weeks of usage to one month: x 52 / 12 / 4. */
export const MONTH_FROM_4_WEEKS = new Decimal(52).dividedBy(48);

export type PriceImpactItem = { ingredientId: string; name: string; before: D; after: D; beforeDate: string | null; changePct: D; monthly: D };

/**
 * For each ingredient on an invoice with a price per base unit: the change against the price paid before the
 * invoice's date, times how much of it the last 4 weeks of dishes used, as dollars a month. Items not used in any
 * dish sold are listed separately (their change can't be priced on usage).
 */
export function invoicePriceImpact(
  lines: { ingredientId: string; name: string; cost: D }[],
  before: Map<string, { cost: D; date: string | null }>,
  usage4w: Map<string, D>,
): { items: PriceImpactItem[]; total: D; unused: string[] } {
  const items: PriceImpactItem[] = [];
  const unused = new Set<string>();
  const seen = new Set<string>();
  for (const l of lines) {
    if (seen.has(l.ingredientId)) continue; // the caller passes the line that sets the price first
    seen.add(l.ingredientId);
    const prev = before.get(l.ingredientId);
    if (!prev || !prev.cost.greaterThan(0) || prev.cost.equals(l.cost)) continue;
    const used = usage4w.get(l.ingredientId);
    if (!used || !used.greaterThan(0)) { unused.add(l.name); continue; }
    items.push({
      ingredientId: l.ingredientId, name: l.name, before: prev.cost, after: l.cost, beforeDate: prev.date,
      changePct: l.cost.minus(prev.cost).dividedBy(prev.cost).times(100),
      monthly: used.times(l.cost.minus(prev.cost)).times(MONTH_FROM_4_WEEKS),
    });
  }
  items.sort((a, b) => b.monthly.abs().comparedTo(a.monthly.abs()));
  return { items, total: items.reduce((a, i) => a.plus(i.monthly), new Decimal(0)), unused: [...unused].sort() };
}

export type SupplierPrice = { supplier: string; cost: D; date: string };

/**
 * The cheapest other supplier for an item, when it's at least `minPct` % below what was paid last time.
 * `prices` holds the latest price per supplier (recent purchases only); the newest of them is the current one.
 */
export function cheaperSupplier(prices: SupplierPrice[], minPct = new Decimal(5)): { current: SupplierPrice; cheaper: SupplierPrice; savingPct: D } | null {
  if (prices.length < 2) return null;
  const byDate = prices.slice().sort((a, b) => b.date.localeCompare(a.date));
  const current = byDate[0];
  const others = byDate.slice(1).filter((p) => p.supplier.toLowerCase() !== current.supplier.toLowerCase());
  if (!others.length || !current.cost.greaterThan(0)) return null;
  const cheaper = others.reduce((m, p) => (p.cost.lessThan(m.cost) ? p : m));
  const savingPct = current.cost.minus(cheaper.cost).dividedBy(current.cost).times(100);
  return savingPct.greaterThanOrEqualTo(minPct) ? { current, cheaper, savingPct } : null;
}

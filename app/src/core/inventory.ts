// Food cost from inventory counts: what was actually used = opening stock + food bought − closing stock.
// Purchases-only food cost swings when a restaurant stocks up one week and buys little the next; counts fix that.
import { Decimal, type Decimal as D } from './decimal';
import { addDays } from './costing';

export type Count = { locationId: string; date: string; value: D };

/**
 * The opening and closing counts for a week. A count taken on the last night of the week or the next morning
 * both close it (and open the next week), so the same count is never needed twice.
 */
export function countsForWeek(counts: Count[], weekStart: string, locationIds: string[]) {
  const weekEnd = addDays(weekStart, 6);
  const pick = (loc: string, dates: string[]) => {
    for (const d of dates) { const c = counts.find((x) => x.locationId === loc && x.date === d); if (c) return c; }
    return null;
  };
  const opening: Count[] = [];
  const closing: Count[] = [];
  const missing: { locationId: string; which: 'opening' | 'closing' }[] = [];
  for (const loc of locationIds) {
    const o = pick(loc, [addDays(weekStart, -1), weekStart]);
    const c = pick(loc, [weekEnd, addDays(weekEnd, 1)]);
    if (o) opening.push(o); else missing.push({ locationId: loc, which: 'opening' });
    if (c) closing.push(c); else missing.push({ locationId: loc, which: 'closing' });
  }
  return { opening, closing, missing };
}

export type InventoryCost =
  | { ok: true; opening: D; closing: D; used: D; pct: D | null; flags: ('negative_use' | 'big_swing')[] }
  | { ok: false };

/** Used = opening + purchases − closing; % over food sales. Never guesses a missing count. */
export function inventoryFoodCost(opts: { opening: Count[]; closing: Count[]; missing: unknown[]; purchases: D; foodSales: D }): InventoryCost {
  if (opts.missing.length || !opts.opening.length) return { ok: false };
  const opening = opts.opening.reduce((a, c) => a.plus(c.value), new Decimal(0));
  const closing = opts.closing.reduce((a, c) => a.plus(c.value), new Decimal(0));
  const used = opening.plus(opts.purchases).minus(closing);
  const flags: ('negative_use' | 'big_swing')[] = [];
  // Using less than nothing means a count or an invoice is wrong (or an invoice is dated in another week).
  if (used.isNegative()) flags.push('negative_use');
  // Stock that doubled or halved in a week is possible but worth a second look (often a typo in the count).
  const lo = Decimal.min(opening, closing), hi = Decimal.max(opening, closing);
  if (lo.greaterThan(0) && hi.dividedBy(lo).greaterThan(2)) flags.push('big_swing');
  if (lo.isZero() && hi.greaterThan(0)) flags.push('big_swing');
  const pct = opts.foodSales.greaterThan(0) ? used.dividedBy(opts.foodSales).times(100) : null;
  return { ok: true, opening, closing, used, pct, flags };
}

// Stock going out (sold to another business, moved to another kitchen): product bought but not used in the
// restaurant's own dishes. Valued at what was paid for it and taken out of purchases, so food cost isn't skewed.
// Pure: decimal math only.
import { Decimal, parseAmount } from './decimal';
import { countsInFoodCost } from './categories';
import { convert, normalizeUnit, type Dimension } from './units';

type D = Decimal;

export const STOCK_OUT_REASONS = {
  sold: 'Sold to another business',
  moved: 'Moved to another kitchen or location',
  other: 'Other',
} as const;
export type StockOutReason = keyof typeof STOCK_OUT_REASONS;

export type ValuedStockOut = { category: string; notFood: boolean; value: unknown };
export type StockOutSplit = { food: D; alcohol: D; nonFood: D; unpriced: number; count: number };

/** Splits valued entries the same way purchases are split: food cost, bar, and not food. Unpriced ones are counted, never guessed. */
export function splitStockOut(rows: ValuedStockOut[]): StockOutSplit {
  const out: StockOutSplit = { food: new Decimal(0), alcohol: new Decimal(0), nonFood: new Decimal(0), unpriced: 0, count: rows.length };
  for (const r of rows) {
    const v = parseAmount(r.value as string);
    if (!v) { out.unpriced++; continue; }
    if (!r.notFood && countsInFoodCost(r.category)) out.food = out.food.plus(v);
    else if (r.category === 'alcohol') out.alcohol = out.alcohol.plus(v);
    else out.nonFood = out.nonFood.plus(v);
  }
  return out;
}

/**
 * How much one purchase unit of a past invoice line held, in the ingredient's base unit (g / ml / each):
 * unit price ÷ price per base unit (the price per base unit was itself worked out from that line's pack).
 */
export function basePerPack(unitPrice: unknown, costPerBase: unknown): D | null {
  const p = parseAmount(unitPrice as string), c = parseAmount(costPerBase as string);
  if (!p || !c || !p.greaterThan(0) || !c.greaterThan(0)) return null;
  return p.dividedBy(c);
}

/** "What a pack is", from the invoice line: the printed pack (e.g. 4/10 LB) when bought by the case, else 1 of the billed unit. */
export function packLabel(line: { pack_text: string | null; quantity_unit: string | null }): string {
  const qtyUnit = normalizeUnit(line.quantity_unit);
  if (qtyUnit && qtyUnit !== 'ea') return `1 ${qtyUnit}`;
  return line.pack_text?.trim() || 'pack';
}

/** A base amount in a unit people use: lb for weight, gal (or fl oz under a quart) for volume, each for count. */
export function describeBase(base: D, dimension: Dimension): string {
  const fmt = (d: D) => d.toDecimalPlaces(2).toFixed().replace(/\.?0+$/, (m) => (m.includes('.') ? '' : m));
  if (dimension === 'mass') return `${fmt(convert(base, 'g', 'lb'))} lb`;
  if (dimension === 'volume') {
    const gal = convert(base, 'ml', 'gal');
    return gal.greaterThanOrEqualTo('0.25') ? `${fmt(gal)} gal` : `${fmt(convert(base, 'ml', 'fl oz'))} fl oz`;
  }
  return `${fmt(base)} each`;
}

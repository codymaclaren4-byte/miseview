// Human-friendly price units for ingredients (from price per base unit g / ml / ea).
import { Decimal, parseAmount, type Decimal as D } from './decimal';
import { convert, type Dimension } from './units';
import { formatMoney } from './format';

const DISPLAY: Record<Dimension, { unit: 'lb' | 'oz' | 'gal' | 'fl oz' | 'ea'; label: string }[]> = {
  mass: [{ unit: 'lb', label: 'lb' }, { unit: 'oz', label: 'oz' }],
  volume: [{ unit: 'gal', label: 'gal' }, { unit: 'fl oz', label: 'fl oz' }],
  count: [{ unit: 'ea', label: 'each' }],
};
const BASE = { mass: 'g', volume: 'ml', count: 'ea' } as const;

/** e.g. 0.00139 $/g -> [{ text: "$0.63 / lb" }, { text: "$0.0394 / oz" }] */
export function ingredientPrices(costPerBase: unknown, dimension: Dimension): { unit: string; value: D; text: string }[] {
  const c = costPerBase instanceof Decimal ? costPerBase : parseAmount(costPerBase as string);
  if (!c) return [];
  return DISPLAY[dimension].map((d) => {
    const value = c.times(convert(new Decimal(1), d.unit, BASE[dimension]));
    return { unit: d.unit, value, text: `${formatMoney(value, 'USD', value.abs().lessThan(1) ? 4 : 2)} / ${d.label}` };
  });
}

export const DIMENSION_LABEL: Record<Dimension, string> = { mass: 'By weight', volume: 'By volume', count: 'By count' };

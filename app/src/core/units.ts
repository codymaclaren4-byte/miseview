// Units of measure. Conversions are exact by definition (US customary / SI).
// Weight <-> volume is never converted here: that needs an ingredient density.
import { Decimal } from './decimal';

export type Dimension = 'mass' | 'volume' | 'count';
export type UnitCode = 'g' | 'kg' | 'oz' | 'lb' | 'ml' | 'l' | 'tsp' | 'tbsp' | 'fl oz' | 'cup' | 'pt' | 'qt' | 'gal' | 'ea' | 'dozen';

// Factor to the base unit of the dimension: grams, millilitres, each.
const UNITS: Record<UnitCode, { dim: Dimension; factor: string }> = {
  g: { dim: 'mass', factor: '1' },
  kg: { dim: 'mass', factor: '1000' },
  oz: { dim: 'mass', factor: '28.349523125' },
  lb: { dim: 'mass', factor: '453.59237' },
  ml: { dim: 'volume', factor: '1' },
  l: { dim: 'volume', factor: '1000' },
  tsp: { dim: 'volume', factor: '4.92892159375' },
  tbsp: { dim: 'volume', factor: '14.78676478125' },
  'fl oz': { dim: 'volume', factor: '29.5735295625' },
  cup: { dim: 'volume', factor: '236.5882365' },
  pt: { dim: 'volume', factor: '473.176473' },
  qt: { dim: 'volume', factor: '946.352946' },
  gal: { dim: 'volume', factor: '3785.411784' },
  ea: { dim: 'count', factor: '1' },
  dozen: { dim: 'count', factor: '12' },
};

export const UNIT_CODES = Object.keys(UNITS) as UnitCode[];

const ALIASES: Record<string, UnitCode> = {
  g: 'g', gr: 'g', gm: 'g', gram: 'g', grams: 'g',
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  oz: 'oz', ozs: 'oz', ounce: 'oz', ounces: 'oz', 'wt oz': 'oz',
  lb: 'lb', lbs: 'lb', '#': 'lb', pound: 'lb', pounds: 'lb',
  ml: 'ml', milliliter: 'ml', millilitre: 'ml', milliliters: 'ml',
  l: 'l', lt: 'l', ltr: 'l', liter: 'l', litre: 'l', liters: 'l', litres: 'l',
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  tbsp: 'tbsp', tbs: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
  'fl oz': 'fl oz', floz: 'fl oz', 'fl. oz': 'fl oz', 'fluid ounce': 'fl oz', 'fluid ounces': 'fl oz',
  // No bare "c": on invoices it usually means case, and reading a case as a cup would misprice it.
  cup: 'cup', cups: 'cup',
  pt: 'pt', pint: 'pt', pints: 'pt',
  qt: 'qt', quart: 'qt', quarts: 'qt',
  gal: 'gal', gals: 'gal', gallon: 'gal', gallons: 'gal', ga: 'gal',
  ea: 'ea', each: 'ea', ct: 'ea', count: 'ea', pc: 'ea', pcs: 'ea', piece: 'ea', pieces: 'ea', unit: 'ea', units: 'ea',
  dz: 'dozen', doz: 'dozen', dozen: 'dozen',
};

/** Map a printed unit to a known unit code, or null if it isn't a measurable unit (e.g. "case"). */
export function normalizeUnit(raw: string | null | undefined): UnitCode | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase().replace(/\.$/, '').replace(/\s+/g, ' ');
  return ALIASES[key] ?? null;
}

export const dimensionOf = (u: UnitCode): Dimension => UNITS[u].dim;

/** Convert an amount between units of the same dimension. Throws across dimensions. */
export function convert(amount: Decimal, from: UnitCode, to: UnitCode): Decimal {
  const a = UNITS[from];
  const b = UNITS[to];
  if (a.dim !== b.dim) {
    throw new Error(`Cannot convert ${from} to ${to} without a density.`);
  }
  return amount.times(a.factor).dividedBy(b.factor);
}

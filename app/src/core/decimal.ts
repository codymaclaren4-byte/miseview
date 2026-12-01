// Deterministic decimal arithmetic for all customer-facing money and quantity math.
// No floating point: values travel as strings and are computed with decimal.js.
import DecimalBase from 'decimal.js';

export const Decimal = DecimalBase.clone({ precision: 40, rounding: DecimalBase.ROUND_HALF_UP });
export type Decimal = InstanceType<typeof Decimal>;

/** Strict parse of a printed amount. Returns null (never a guess) when it isn't a clear number. */
export function parseAmount(input: unknown): Decimal | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') {
    return Number.isFinite(input) ? new Decimal(String(input)) : null;
  }
  if (typeof input !== 'string') return null;
  let s = input.trim();
  if (!s) return null;
  let negative = false;
  // Accounting negatives: (12.50) or 12.50- or 12.50CR
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1).trim(); }
  if (/-$/.test(s)) { negative = !negative; s = s.slice(0, -1).trim(); }
  if (/\s*CR$/i.test(s)) { negative = !negative; s = s.replace(/\s*CR$/i, ''); }
  s = s.replace(/^\$/, '').replace(/^-\$/, '-').trim();
  // Thousands separators only in the canonical position (1,234,567.89)
  if (/,/.test(s)) {
    if (!/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return null;
    s = s.replace(/,/g, '');
  }
  if (!/^-?\d+(\.\d+)?$|^-?\.\d+$/.test(s)) return null;
  const d = new Decimal(s);
  return negative ? d.negated() : d;
}

export const toMoney = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
/** String for Postgres numeric columns; null stays null. */
export const toDb = (d: Decimal | null, places: number) => (d === null ? null : d.toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed(places));

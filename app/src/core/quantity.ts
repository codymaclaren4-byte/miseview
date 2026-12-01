// Recipe amounts as written ("1 1/2", "½", "0.25", "2-3") -> exact decimals. Ranges and
// vague amounts return null so a person fills them in; nothing is guessed.
import { Decimal, type Decimal as D } from './decimal';

const VULGAR: Record<string, [number, number]> = {
  '½': [1, 2], '⅓': [1, 3], '⅔': [2, 3], '¼': [1, 4], '¾': [3, 4], '⅕': [1, 5], '⅖': [2, 5], '⅗': [3, 5], '⅘': [4, 5],
  '⅙': [1, 6], '⅚': [5, 6], '⅛': [1, 8], '⅜': [3, 8], '⅝': [5, 8], '⅞': [7, 8],
};

export function parseQuantity(raw: string | null | undefined): D | null {
  if (!raw) return null;
  let s = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s || /\d\s*(-|–|to|or)\s*\d/.test(s)) return null; // ranges are ambiguous
  // "1½" or "1 ½"
  for (const [ch, [n, d]] of Object.entries(VULGAR)) {
    if (s.includes(ch)) {
      const before = s.slice(0, s.indexOf(ch)).trim();
      if (s.slice(s.indexOf(ch) + 1).trim()) return null;
      const whole = before ? (/^\d+$/.test(before) ? new Decimal(before) : null) : new Decimal(0);
      return whole === null ? null : whole.plus(new Decimal(n).dividedBy(d));
    }
  }
  s = s.replace(/,/g, '');
  let m = /^(\d+) (\d+)\/(\d+)$/.exec(s);
  if (m) return +m[3] === 0 ? null : new Decimal(m[1]).plus(new Decimal(m[2]).dividedBy(m[3]));
  m = /^(\d+)\/(\d+)$/.exec(s);
  if (m) return +m[2] === 0 ? null : new Decimal(m[1]).dividedBy(m[2]);
  m = /^(\d+(\.\d+)?|\.\d+)$/.exec(s);
  if (m) return new Decimal(s);
  return null;
}

/**
 * An amount typed into a recipe or menu form, stored as numeric(12,4): fractions and decimals both work.
 * Returns the exact string to store, or null when it isn't a usable amount greater than zero
 * (including amounts too small to store, which would silently become 0).
 */
export function normalizeAmount(raw: string | null | undefined, places = 4): string | null {
  const d = parseQuantity(raw);
  if (!d || !d.greaterThan(0)) return null;
  const rounded = d.toDecimalPlaces(places);
  if (!rounded.greaterThan(0) || rounded.greaterThanOrEqualTo('1e8')) return null;
  return rounded.toFixed();
}

// Display formatting from exact decimals (no floating point).
import { Decimal, parseAmount } from './decimal';

const group = (intPart: string) => intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const SYMBOLS: Record<string, string> = { USD: '$', CAD: 'CA$', EUR: '€', GBP: '£', AUD: 'A$' };

export function formatMoney(value: unknown, currency: string | null = 'USD', places = 2): string {
  const d = value instanceof Decimal ? value : parseAmount(value as string);
  if (!d) return '—';
  const fixed = d.abs().toFixed(places, Decimal.ROUND_HALF_UP);
  const [i, f] = fixed.split('.');
  const sym = SYMBOLS[currency ?? 'USD'] ?? `${currency} `;
  return `${d.isNegative() && !d.isZero() ? '−' : ''}${sym}${group(i)}${f ? `.${f}` : ''}`;
}

/** Money with 4 decimals below $1 (unit costs like $0.0394), else 2. */
export function formatUnitMoney(value: unknown, currency: string | null = 'USD'): string {
  const d = value instanceof Decimal ? value : parseAmount(value as string);
  if (!d) return '—';
  return formatMoney(d, currency, d.abs().lessThan(1) ? 4 : 2);
}

/** Percentage with one decimal, e.g. 28.4%. */
export function formatPct(value: unknown): string {
  const d = value instanceof Decimal ? value : parseAmount(value as string);
  return d ? `${d.toFixed(1, Decimal.ROUND_HALF_UP)}%` : '—';
}

/** Quantity without trailing zeros: "12.5000" -> "12.5". */
export function formatQty(value: unknown): string {
  const d = value instanceof Decimal ? value : parseAmount(value as string);
  if (!d) return '—';
  const [i, f] = d.toFixed().split('.');
  return `${d.isNegative() ? '−' : ''}${group(i.replace('-', ''))}${f ? `.${f}` : ''}`;
}

export function formatDate(iso: string | null, opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' }): string {
  if (!iso) return '—';
  const s = iso.length === 10 ? `${iso}T12:00:00Z` : iso;
  const date = new Date(s);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
}

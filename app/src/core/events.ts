// Event invoices (private events, catering, buyouts billed outside the POS): totals math.
// Pure and deterministic: decimal.js only, amounts in and out as exact strings / Decimals, cents rounded half-up.
//
// Order of operations (what the printed invoice shows, top to bottom):
//   line amount   = quantity × unit price, rounded to cents (per-person lines: quantity = guest count)
//   subtotal      = sum of line amounts
//   discount      = a dollar amount (never more than the subtotal) or a % of the subtotal; spread over the lines
//                   in proportion to their amounts so each line's net amount is what it really sold for
//   service charge= % of (subtotal − discount)
//   sales tax     = % of the net amount of the lines marked taxable (+ the service charge when it is taxable)
//   gratuity      = a dollar amount or a % of (subtotal − discount); never taxed, never sales (it is the staff's)
//   total         = subtotal − discount + service charge + tax + gratuity
//   balance due   = total − payments (deposits included); negative means the customer paid too much
//
// What counts as sales (feeds the P&L the same way POS sales do): each line's net amount by its category
// (food / bar drinks / not sales), plus the service charge as "not sales". Tax and gratuity are never sales.
import { Decimal, parseAmount } from './decimal';

type D = Decimal;
export type EventCategory = 'food' | 'alcohol' | 'not_sales';
export const EVENT_CATEGORIES: Record<EventCategory, string> = {
  food: 'Food',
  alcohol: 'Bar drinks',
  not_sales: 'Not sales (room fee, gift cards, merchandise…)',
};
export const PAYMENT_METHODS = { cash: 'Cash', check: 'Check', card: 'Card', transfer: 'Bank transfer', other: 'Other' } as const;
export type PaymentMethod = keyof typeof PAYMENT_METHODS;
export type Adjustment = { kind: 'amount' | 'percent'; value: D } | null;

export type EventLineIn = { quantity: D; unitPrice: D; category: EventCategory; taxable: boolean };
export type EventTotalsIn = {
  lines: EventLineIn[];
  discount: Adjustment;
  servicePct: D | null;
  serviceTaxable: boolean;
  taxPct: D | null;
  gratuity: Adjustment;
  payments: D[];
};
export type EventLineOut = { amount: D; discount: D; net: D };
export type EventTotals = {
  lines: EventLineOut[];
  subtotal: D;
  discount: D;
  service: D;
  taxableBase: D;
  tax: D;
  gratuity: D;
  total: D;
  paid: D;
  balance: D;
  sales: Record<EventCategory, D>;
};

const ZERO = new Decimal(0);
export const cents = (d: D) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const pctOf = (base: D, pct: D | null) => (pct ? cents(base.times(pct).dividedBy(100)) : ZERO);

/**
 * Split `total` (cents) over `weights` in proportion, so the parts add up exactly to `total`.
 * Largest-remainder: each part is rounded down to the cent, then the leftover cents go to the largest remainders
 * (ties: earlier line first). Weights of zero get nothing.
 */
export function allocate(total: D, weights: D[]): D[] {
  const sum = weights.reduce((a, w) => a.plus(w), ZERO);
  if (total.isZero() || sum.isZero()) return weights.map(() => ZERO);
  const raw = weights.map((w) => total.times(w).dividedBy(sum));
  const floor = raw.map((r) => r.toDecimalPlaces(2, Decimal.ROUND_DOWN));
  let left = total.minus(floor.reduce((a, f) => a.plus(f), ZERO)).times(100).round().toNumber(); // whole cents
  const order = raw.map((r, i) => ({ i, rem: r.minus(floor[i]) })).sort((a, b) => b.rem.comparedTo(a.rem) || a.i - b.i);
  const out = [...floor];
  for (const { i } of order) {
    if (left <= 0) break;
    if (weights[i].isZero()) continue;
    out[i] = out[i].plus('0.01');
    left--;
  }
  return out;
}

export function eventTotals(input: EventTotalsIn): EventTotals {
  const amounts = input.lines.map((l) => cents(l.quantity.times(l.unitPrice)));
  const subtotal = amounts.reduce((a, x) => a.plus(x), ZERO);

  let discount = ZERO;
  if (input.discount && input.discount.value.greaterThan(0)) {
    discount = input.discount.kind === 'percent' ? pctOf(subtotal, Decimal.min(input.discount.value, 100)) : cents(input.discount.value);
    discount = Decimal.min(discount, subtotal);
  }
  const shares = allocate(discount, amounts);
  const lines = amounts.map((amount, i) => ({ amount, discount: shares[i], net: amount.minus(shares[i]) }));
  const afterDiscount = subtotal.minus(discount);

  const service = pctOf(afterDiscount, input.servicePct);
  const taxableBase = lines.reduce((a, l, i) => (input.lines[i].taxable ? a.plus(l.net) : a), ZERO).plus(input.serviceTaxable ? service : ZERO);
  const tax = pctOf(taxableBase, input.taxPct);
  let gratuity = ZERO;
  if (input.gratuity && input.gratuity.value.greaterThan(0)) {
    gratuity = input.gratuity.kind === 'percent' ? pctOf(afterDiscount, input.gratuity.value) : cents(input.gratuity.value);
  }
  const total = afterDiscount.plus(service).plus(tax).plus(gratuity);
  const paid = input.payments.reduce((a, p) => a.plus(cents(p)), ZERO);

  const sales: Record<EventCategory, D> = { food: ZERO, alcohol: ZERO, not_sales: ZERO };
  lines.forEach((l, i) => { sales[input.lines[i].category] = sales[input.lines[i].category].plus(l.net); });
  sales.not_sales = sales.not_sales.plus(service);

  return { lines, subtotal, discount, service, taxableBase, tax, gratuity, total, paid, balance: total.minus(paid), sales };
}

/** Status shown in lists. "overdue" and "partly paid" are worked out, never stored. */
export type StoredStatus = 'draft' | 'sent' | 'paid' | 'void';
export type ShownStatus = StoredStatus | 'overdue' | 'partly_paid';
export function shownStatus(status: StoredStatus, dueDate: string, today: string, total: D, paid: D): ShownStatus {
  if (status !== 'sent') return status;
  if (paid.greaterThanOrEqualTo(total)) return 'paid';
  if (dueDate < today) return 'overdue';
  return paid.greaterThan(0) ? 'partly_paid' : 'sent';
}
/** After payments change: a sent invoice that is fully paid becomes paid, and a paid one that no longer is goes back. */
export function statusAfterPayments(status: StoredStatus, total: D, paid: D): StoredStatus {
  if (status !== 'sent' && status !== 'paid') return status;
  return paid.greaterThanOrEqualTo(total) ? 'paid' : 'sent';
}
/** Issued invoices count in sales (on the event date); drafts and void ones never do. */
export const countsInSales = (status: StoredStatus) => status === 'sent' || status === 'paid';

/** Next invoice number: prefix + at least 4 digits (EV-0001). */
export const invoiceNumber = (prefix: string, n: number) => `${prefix}${String(n).padStart(4, '0')}`;

/**
 * Strict money / percent / quantity input from a form field ("$1,250.00", "18", "12.5%").
 * Returns null for empty, an error for anything that isn't a clear non-negative number within range.
 */
export function parseInput(raw: string | null | undefined, kind: 'money' | 'percent' | 'quantity'): D | null | { error: string } {
  const s = (raw ?? '').trim().replace(/%$/, '').trim();
  if (!s) return null;
  const d = parseAmount(s);
  const label = kind === 'money' ? 'an amount in dollars, e.g. 45.00' : kind === 'percent' ? 'a percentage between 0 and 100, e.g. 20' : 'a quantity, e.g. 40';
  if (!d || d.isNegative()) return { error: `Enter ${label}.` };
  if (kind === 'percent' && d.greaterThan(100)) return { error: `Enter ${label}.` };
  if (kind !== 'percent' && d.greaterThanOrEqualTo('1e9')) return { error: 'That amount is too large.' };
  const places = kind === 'money' ? 2 : 3;
  if (d.decimalPlaces() > places) return { error: kind === 'money' ? 'Use whole cents, e.g. 12.50.' : `Use at most ${places} decimal places.` };
  return d;
}

/** Sales lines posted from an event invoice have item keys "event:<invoice id>:<category>". */
export const isEventItemKey = (key: string | null | undefined) => !!key && /^event:[0-9a-f-]{36}:(food|alcohol|not_sales)$/.test(key);

// POS sales sync math (Square first). Pure: no I/O. Turns orders into per-day, per-item sales rows
// that land in the same sales tables as an uploaded CSV export.
import { Decimal, parseAmount } from './decimal';
import { addDays } from './costing';
import { itemKeyOf } from './csv';

export type SqMoney = { amount?: number | null; currency?: string | null } | null | undefined;
export type SqLine = { name?: string | null; variation_name?: string | null; quantity?: string | null; item_type?: string | null; gross_sales_money?: SqMoney; total_discount_money?: SqMoney };
export type SqReturnLine = { name?: string | null; variation_name?: string | null; quantity?: string | null; item_type?: string | null; gross_return_money?: SqMoney; total_discount_money?: SqMoney };
export type SqOrder = { id?: string; state?: string | null; closed_at?: string | null; line_items?: SqLine[] | null; returns?: { return_line_items?: SqReturnLine[] | null }[] | null };

export type DayLine = { item: string; key: string; qty: Decimal; net: Decimal; giftCard: boolean };

// Square money is in the currency's smallest unit (cents). Zero-decimal currencies Square operates in: JPY.
const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK']);
export function moneyOf(m: SqMoney): Decimal {
  const amt = m?.amount;
  if (typeof amt !== 'number' || !Number.isFinite(amt)) return new Decimal(0);
  return new Decimal(amt).div(ZERO_DECIMAL.has((m?.currency ?? '').toUpperCase()) ? 1 : 100);
}

/** "Burger" + "Double" → "Burger (Double)"; Square's default variation "Regular" is left off. */
export function squareItemName(name?: string | null, variation?: string | null, itemType?: string | null): string {
  const base = (name ?? '').trim() || (itemType === 'GIFT_CARD' ? 'Gift card' : itemType === 'CUSTOM_AMOUNT' ? 'Custom amount' : 'Unnamed item');
  const v = (variation ?? '').trim();
  const full = v && v.toLowerCase() !== 'regular' && v.toLowerCase() !== base.toLowerCase() ? `${base} (${v})` : base;
  return full.slice(0, 200);
}

/** The restaurant's calendar day for an instant. */
export function localDate(iso: string, timeZone: string): string | null {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  try { return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t); } catch { return null; }
}

/** A UTC window wide enough to hold every local day from..to in any time zone (filtered to local days afterwards). */
export function utcWindow(from: string, to: string): { start: string; end: string } {
  const start = new Date(`${from}T00:00:00Z`); start.setUTCHours(start.getUTCHours() - 15);
  const end = new Date(`${addDays(to, 1)}T00:00:00Z`); end.setUTCHours(end.getUTCHours() + 15);
  return { start: start.toISOString(), end: end.toISOString() };
}

/**
 * Net sales per item per local day: gross sales minus discounts (tax and tips excluded), returns subtracted on the day
 * the return closed. Only COMPLETED orders count.
 */
export function aggregateSquareOrders(orders: SqOrder[], opts: { timeZone: string; from: string; to: string }): Map<string, DayLine[]> {
  const days = new Map<string, Map<string, DayLine>>();
  const add = (date: string, name: string, itemType: string | null | undefined, qty: Decimal, net: Decimal) => {
    const key = itemKeyOf(name);
    if (!key) return;
    const day = days.get(date) ?? new Map<string, DayLine>();
    const l = day.get(key) ?? { item: name, key, qty: new Decimal(0), net: new Decimal(0), giftCard: false };
    l.qty = l.qty.plus(qty); l.net = l.net.plus(net);
    if (itemType === 'GIFT_CARD') l.giftCard = true;
    day.set(key, l); days.set(date, day);
  };
  for (const o of orders) {
    if (o.state && o.state !== 'COMPLETED') continue;
    if (!o.closed_at) continue;
    const date = localDate(o.closed_at, opts.timeZone);
    if (!date || date < opts.from || date > opts.to) continue;
    for (const li of o.line_items ?? []) {
      const qty = parseAmount(li.quantity ?? '') ?? new Decimal(1);
      add(date, squareItemName(li.name, li.variation_name, li.item_type), li.item_type, qty, moneyOf(li.gross_sales_money).minus(moneyOf(li.total_discount_money)));
    }
    for (const r of o.returns ?? []) {
      for (const rl of r.return_line_items ?? []) {
        const qty = parseAmount(rl.quantity ?? '') ?? new Decimal(1);
        add(date, squareItemName(rl.name, rl.variation_name, rl.item_type), rl.item_type, qty.neg(), moneyOf(rl.gross_return_money).minus(moneyOf(rl.total_discount_money)).neg());
      }
    }
  }
  const out = new Map<string, DayLine[]>();
  for (const [d, m] of days) {
    const lines = [...m.values()].filter((l) => !l.qty.isZero() || !l.net.isZero()).sort((a, b) => a.key.localeCompare(b.key));
    if (lines.length) out.set(d, lines);
  }
  return out;
}

/** Canonical text of one day's rows (hashed by the server): a re-sync with identical data changes nothing. */
export function dayCanonical(lines: DayLine[]): string {
  return lines.map((l) => `${l.key}\t${l.qty.toFixed(3)}\t${l.net.toFixed(2)}`).join('\n');
}

/**
 * Days to pull: first sync goes back `initialDays`; later syncs re-check the last `recheckDays` (Square offline orders
 * arrive up to 72 h late; Toast refunds land on the order's business day, so Toast re-checks two weeks).
 */
export function syncRange(today: string, syncedThrough: string | null, initialDays = 56, recheckDays = 3): { from: string; to: string } {
  const earliest = addDays(today, -(initialDays - 1));
  if (!syncedThrough) return { from: earliest, to: today };
  const from = addDays(syncedThrough, -recheckDays);
  return { from: from < earliest ? earliest : from, to: today };
}

export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

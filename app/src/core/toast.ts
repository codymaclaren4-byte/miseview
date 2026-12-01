// Toast (Standard API access) sales + menu parsing. Pure: no I/O.
// Toast's docs don't say whether a selection's `price` is per unit or the line total, or whether add-ons
// (modifiers) are inside it. Instead of guessing, the reading is CHOSEN FROM THE DATA: it must add up to each
// check's own pre-tax `amount`. If no reading adds up, nothing is imported (inferToastPriceMode returns null).
import { Decimal } from './decimal';
import { itemKeyOf } from './csv';
import type { DayLine } from './pos';
import type { PosMenuItem } from './menu-import';

type Num = number | string | null | undefined;
export type TSelection = {
  displayName?: string | null; quantity?: Num; price?: Num; voided?: boolean | null; deleted?: boolean | null;
  selectionType?: string | null; modifiers?: TSelection[] | null;
  refundDetails?: { refundAmount?: Num } | { refundAmount?: Num }[] | null;
};
export type TCheck = { voided?: boolean | null; deleted?: boolean | null; amount?: Num; selections?: TSelection[] | null };
export type TOrder = { businessDate?: number | string | null; voided?: boolean | null; deleted?: boolean | null; checks?: TCheck[] | null };
export type PriceMode = 'line' | 'line+mods' | 'unit' | 'unit+mods';
const MODES: PriceMode[] = ['line', 'line+mods', 'unit', 'unit+mods'];

const dec = (v: Num): Decimal | null => {
  if (v === null || v === undefined || v === '') return null;
  try { const d = new Decimal(String(v)); return d.isFinite() ? d : null; } catch { return null; }
};
const live = (x: { voided?: boolean | null; deleted?: boolean | null }) => !x.voided && !x.deleted;
// Selling or reloading a gift card is not food sales; paying a house account isn't a sale at all.
const NOT_A_SALE = new Set(['HOUSE_ACCOUNT_PAY_BALANCE']);
const GIFT = new Set(['TOAST_CARD_SELL', 'TOAST_CARD_RELOAD']);

/** Money for one selection under a reading of `price`. */
export function selectionNet(s: TSelection, mode: PriceMode): Decimal {
  const qty = dec(s.quantity) ?? new Decimal(1);
  const base = dec(s.price) ?? new Decimal(0);
  let v = mode.startsWith('unit') ? base.times(qty) : base;
  if (mode.endsWith('+mods')) for (const m of s.modifiers ?? []) if (live(m)) v = v.plus(selectionNet(m, mode));
  return v;
}

export type PriceCheck =
  | { status: 'ok'; mode: PriceMode }     // one reading fits the checks that can tell the readings apart
  | { status: 'any' }                      // every reading gives the same totals here (single items, no priced add-ons)
  | { status: 'mismatch'; usable: number }; // no reading adds up: don't import

/**
 * Which reading of `price` makes checks add up (to the cent) to their own pre-tax amount.
 * Only checks where the readings give DIFFERENT totals can decide; the winner is the reading with the most matches,
 * and it must fit at least 95% of those deciding checks and 95% of all checks.
 */
export function inferToastPriceMode(orders: TOrder[]): PriceCheck {
  const hits = new Map<PriceMode, number>(MODES.map((m) => [m, 0]));
  const decHits = new Map<PriceMode, number>(MODES.map((m) => [m, 0]));
  let usable = 0, deciding = 0;
  for (const o of orders) {
    if (!live(o)) continue;
    for (const c of o.checks ?? []) {
      const amount = dec(c.amount);
      const sels = (c.selections ?? []).filter((s) => live(s) && !NOT_A_SALE.has(s.selectionType ?? ''));
      if (!live(c) || amount === null || !sels.length) continue;
      usable++;
      const sums = MODES.map((m) => sels.reduce((t, s) => t.plus(selectionNet(s, m)), new Decimal(0)));
      const decides = sums.some((x) => !x.equals(sums[0]));
      if (decides) deciding++;
      MODES.forEach((m, i) => {
        if (sums[i].minus(amount).abs().lessThanOrEqualTo(0.011)) { hits.set(m, hits.get(m)! + 1); if (decides) decHits.set(m, decHits.get(m)! + 1); }
      });
    }
  }
  if (!usable) return { status: 'any' };
  const best = [...MODES].sort((a, b) => decHits.get(b)! - decHits.get(a)! || hits.get(b)! - hits.get(a)!)[0];
  const fitsAll = hits.get(best)! / usable >= 0.95;
  if (!deciding) return fitsAll ? { status: 'any' } : { status: 'mismatch', usable };
  if (fitsAll && decHits.get(best)! / deciding >= 0.95) return { status: 'ok', mode: best };
  return { status: 'mismatch', usable };
}

/** Net sales per item per Toast business day (voids/deletes excluded; refunds subtracted on the order's day). */
export function aggregateToastOrders(orders: TOrder[], mode: PriceMode, opts: { from: string; to: string }): Map<string, DayLine[]> {
  const days = new Map<string, Map<string, DayLine>>();
  for (const o of orders) {
    if (!live(o)) continue;
    const bd = String(o.businessDate ?? '');
    if (!/^\d{8}$/.test(bd)) continue;
    const date = `${bd.slice(0, 4)}-${bd.slice(4, 6)}-${bd.slice(6, 8)}`;
    if (date < opts.from || date > opts.to) continue;
    for (const c of o.checks ?? []) {
      if (!live(c)) continue;
      for (const s of c.selections ?? []) {
        if (!live(s) || NOT_A_SALE.has(s.selectionType ?? '')) continue;
        const gift = GIFT.has(s.selectionType ?? '');
        const name = ((s.displayName ?? '').trim() || (gift ? 'Gift card' : 'Open item')).slice(0, 200);
        const key = itemKeyOf(name);
        if (!key) continue;
        const refunds = (Array.isArray(s.refundDetails) ? s.refundDetails : s.refundDetails ? [s.refundDetails] : [])
          .reduce((t, r) => t.plus(dec(r.refundAmount) ?? 0), new Decimal(0));
        const day = days.get(date) ?? new Map<string, DayLine>();
        const l = day.get(key) ?? { item: name, key, qty: new Decimal(0), net: new Decimal(0), giftCard: false };
        l.qty = l.qty.plus(dec(s.quantity) ?? 1);
        l.net = l.net.plus(selectionNet(s, mode)).minus(refunds);
        if (gift) l.giftCard = true;
        day.set(key, l); days.set(date, day);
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

type TItem = { name?: string | null; price?: Num; pricingStrategy?: string | null; salesCategory?: { name?: string | null } | null };
type TGroup = { name?: string | null; menuItems?: TItem[] | null; menuGroups?: TGroup[] | null };
export type TMenus = { menus?: { name?: string | null; menuGroups?: TGroup[] | null }[] | null };

/** Menu items from GET /menus/v2/menus. Only BASE_PRICE items have one fixed price; others need a price in MiseView. */
export function toastMenuToItems(data: TMenus): PosMenuItem[] {
  const out = new Map<string, PosMenuItem>();
  const walk = (g: TGroup, top: string | null) => {
    const cat = (top ?? g.name ?? '').trim().slice(0, 60) || null;
    for (const it of g.menuItems ?? []) {
      const name = (it.name ?? '').trim().slice(0, 160);
      const key = itemKeyOf(name);
      if (!key) continue;
      const p = it.pricingStrategy === 'BASE_PRICE' ? dec(it.price) : null;
      const price = p && p.greaterThanOrEqualTo(0) ? p.toFixed(2) : null;
      // Bar categories by name ("Raw Bar" / "Salad Bar" are food: the word bar alone doesn't count).
      const alcohol = /\b(alcohol|alcoholic|liquor|beers?|wines?|spirits?|cocktails?|bar drinks?|bar beverages?)\b/i.test(it.salesCategory?.name ?? '');
      const prev = out.get(key);
      // Same name on several menus (lunch/dinner) at different prices: ambiguous, never auto-priced.
      if (prev) { if (prev.price !== price) prev.priceVaries = true; continue; }
      out.set(key, { key, name, price, category: cat, alcohol, priceVaries: false });
    }
    for (const sub of g.menuGroups ?? []) walk(sub, cat);
  };
  for (const m of data.menus ?? []) for (const g of m.menuGroups ?? []) walk(g, null);
  return [...out.values()];
}

/** Toast business dates are yyyymmdd. */
export const toastDate = (iso: string) => iso.replaceAll('-', '');

/** Only Toast's own API hosts may be called with a customer's credentials. */
export function toastHost(raw: string): string | null {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  if (!/^[a-z0-9.-]+\.toasttab\.com$/i.test(u.hostname)) return null;
  return `https://${u.hostname.toLowerCase()}`;
}

// Supplier credit recovery: finds possible billing problems on APPROVED invoices (a person has checked the reading
// against the paper, so what's left is what the supplier printed), drafts the credit request, and spots the credit when
// it arrives. Pure functions, decimal arithmetic, no AI, no I/O. Every amount comes from the invoice itself; nothing is
// guessed. These are things worth checking, not accusations: the wording says so.
import { Decimal, toMoney, type Decimal as D } from './decimal';
import { formatDate, formatMoney, formatUnitMoney } from './format';
import type { LineKind } from './invoice';

export type ClaimKind = 'price_up' | 'line_math' | 'invoice_math' | 'duplicate' | 'short' | 'damaged';

export const CLAIM_KIND_TEXT: Record<ClaimKind, string> = {
  price_up: 'Price went up quietly',
  line_math: 'Line doesn’t add up',
  invoice_math: 'Invoice total doesn’t add up',
  duplicate: 'Possible double charge',
  short: 'Short on delivery',
  damaged: 'Damaged or unusable',
};

export type ClaimInvoice = {
  id: string;
  supplierKey: string | null;      // supplier id, or the normalised supplier name
  supplierName: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;      // YYYY-MM-DD
  subtotal: D | null;
  tax: D | null;
  total: D | null;
  createdAt: string;
};

export type ClaimLine = {
  id: string;
  invoiceId: string;
  position: number;
  kind: LineKind | string;
  description: string;
  itemCode: string | null;
  ingredientId: string | null;
  quantity: D | null;
  quantityUnit: string | null;
  unitPrice: D | null;
  lineTotal: D | null;
  packText: string | null;
  catchWeight: boolean;
};

export type Problem = {
  key: string;                     // stable: the same problem always has the same key (stored on a claim)
  kind: ClaimKind;
  invoiceId: string;
  lineId: string | null;
  supplierName: string | null;
  amount: D;                       // what to ask to be credited (to the cent)
  title: string;
  detail: string;                  // the evidence, in plain words (goes in the email to the supplier)
  hint?: string;                   // advice for the restaurant only (never in the email)
};

const CENT = new Decimal('0.01');
const MIN_CLAIM = new Decimal('0.50');          // smaller differences aren't worth an email
const MIN_PRICE_CLAIM = new Decimal('1.00');
const PRICE_RISE = new Decimal('0.02');         // a "quiet" rise: at least 2 % ...
const SAME_PRICE = new Decimal('0.005');        // ... after at least two orders at the same price (within 0.5 %)

const num = (inv: ClaimInvoice) => (inv.invoiceNumber ? `#${inv.invoiceNumber}` : 'without a number');
const day = (inv: ClaimInvoice) => formatDate(inv.invoiceDate, { month: 'short', day: 'numeric', year: 'numeric' });
const qtyText = (q: D) => q.toDecimalPlaces(3).toString();
const normNo = (s: string | null) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');

/** Product lines identify "the same item from the same supplier": item code, else matched ingredient, else the name. */
function itemKey(inv: ClaimInvoice, l: ClaimLine): string | null {
  if (!inv.supplierKey) return null;
  const id = l.itemCode?.trim() ? `code:${l.itemCode.trim().toUpperCase()}` : l.ingredientId ? `ing:${l.ingredientId}` : `name:${l.description.trim().toUpperCase().replace(/\s+/g, ' ')}`;
  // Compare like with like: the same billing unit and pack (a case price is never compared with a per-lb price).
  const unit = `${(l.quantityUnit ?? '').toUpperCase()}|${(l.packText ?? '').toUpperCase().replace(/\s+/g, '')}|${l.catchWeight ? 'cw' : ''}`;
  return `${inv.supplierKey}|${id}|${unit}`;
}

const byDate = (a: ClaimInvoice, b: ClaimInvoice) =>
  (a.invoiceDate ?? '').localeCompare(b.invoiceDate ?? '') || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/**
 * Possible billing problems on approved invoices dated on or after `since` (older invoices are still used as price
 * history). Pass every approved invoice you have for the period plus some months before it, with their lines.
 */
export function findProblems(invoices: ClaimInvoice[], lines: ClaimLine[], since: string): Problem[] {
  const out: Problem[] = [];
  const linesBy = new Map<string, ClaimLine[]>();
  for (const l of lines) (linesBy.get(l.invoiceId) ?? linesBy.set(l.invoiceId, []).get(l.invoiceId)!).push(l);
  for (const ls of linesBy.values()) ls.sort((a, b) => a.position - b.position);
  const sorted = invoices.filter((i) => i.invoiceDate).sort(byDate);

  // 1. Price went up quietly: the same item was the same price on the last two (or more) orders, then went up.
  const history = new Map<string, { price: D; inv: ClaimInvoice; date: string }[]>();
  for (const inv of sorted) {
    const seenHere = new Map<string, D>();
    for (const l of linesBy.get(inv.id) ?? []) {
      if (l.kind !== 'product' || !l.unitPrice?.greaterThan(0) || !l.quantity?.greaterThan(0)) continue;
      const k = itemKey(inv, l);
      if (!k) continue;
      const past = (history.get(k) ?? []).filter((h) => h.date < inv.invoiceDate!);   // strictly earlier days only
      const last2 = past.slice(-2);
      if (inv.invoiceDate! >= since && last2.length === 2 && !seenHere.has(k)) {
        const [a, b] = last2;
        const stable = a.price.minus(b.price).abs().lessThanOrEqualTo(b.price.times(SAME_PRICE));
        const rise = l.unitPrice.minus(b.price);
        if (stable && rise.greaterThan(b.price.times(PRICE_RISE))) {
          const amount = toMoney(rise.times(l.quantity));
          if (amount.greaterThanOrEqualTo(MIN_PRICE_CLAIM)) {
            const unit = l.quantityUnit ? ` per ${l.quantityUnit.toLowerCase()}` : ' each';
            out.push({
              key: `price:${l.id}`, kind: 'price_up', invoiceId: inv.id, lineId: l.id, supplierName: inv.supplierName, amount,
              title: `${l.description}: ${formatUnitMoney(b.price)} → ${formatUnitMoney(l.unitPrice)}${unit}`,
              detail: `${l.description} was ${formatUnitMoney(b.price)}${unit} on invoice ${num(a.inv)} (${day(a.inv)}) and ${num(b.inv)} (${day(b.inv)}), then ${formatUnitMoney(l.unitPrice)} on invoice ${num(inv)} (${day(inv)}). We weren’t told about a price change, so please credit the difference: ${qtyText(l.quantity)} × ${formatUnitMoney(rise)} = ${formatMoney(amount)}.`,
              hint: 'Only ask if you didn’t agree to the new price.',
            });
          }
        }
      }
      seenHere.set(k, l.unitPrice);
    }
    for (const [k, price] of seenHere) {
      const h = history.get(k) ?? history.set(k, []).get(k)!;
      h.push({ price, inv, date: inv.invoiceDate! });
    }
  }

  for (const inv of sorted) {
    if (inv.invoiceDate! < since) continue;
    const ls = linesBy.get(inv.id) ?? [];

    // 2. A line charged more than quantity × unit price (only overcharges: an undercharge isn't a claim).
    for (const l of ls) {
      if (l.kind !== 'product' || !l.quantity || !l.unitPrice || !l.lineTotal || !l.quantity.greaterThan(0)) continue;
      const expected = toMoney(l.quantity.times(l.unitPrice));
      const over = l.lineTotal.minus(expected);
      const tolerance = Decimal.max(CENT, l.quantity.abs().times('0.005'));
      if (over.greaterThan(tolerance) && over.greaterThanOrEqualTo(MIN_CLAIM)) {
        const amount = toMoney(over);
        out.push({
          key: `math:${l.id}`, kind: 'line_math', invoiceId: inv.id, lineId: l.id, supplierName: inv.supplierName, amount,
          title: `${l.description}: charged ${formatMoney(l.lineTotal)}, should be ${formatMoney(expected)}`,
          detail: `On invoice ${num(inv)} (${day(inv)}), ${l.description} is ${qtyText(l.quantity)} × ${formatUnitMoney(l.unitPrice)} = ${formatMoney(expected)}, but the line total is ${formatMoney(l.lineTotal)}: ${formatMoney(amount)} too much.`,
        });
      }
    }

    // 3. The invoice total is more than its lines, charges and tax add up to.
    if (inv.total && ls.length > 0) {
      const sum = (pred: (l: ClaimLine) => boolean) => ls.filter(pred).reduce((a, l) => (l.lineTotal ? a.plus(l.lineTotal) : a), new Decimal(0));
      const goods = sum((l) => l.kind === 'product' || l.kind === 'credit');
      const charges = sum((l) => l.kind === 'fee' || l.kind === 'other');
      const taxLines = sum((l) => l.kind === 'tax');
      const tax = inv.tax ?? taxLines;
      const candidates = [goods.plus(charges).plus(tax), goods.plus(charges).plus(taxLines), inv.subtotal ? inv.subtotal.plus(tax) : null, inv.subtotal ? inv.subtotal.plus(charges).plus(tax) : null]
        .filter((x): x is D => x !== null).map(toMoney);
      const total = inv.total;
      const matches = candidates.some((c) => c.minus(total).abs().lessThanOrEqualTo(CENT));
      const below = candidates.filter((c) => c.lessThan(total)).sort((a, b) => b.comparedTo(a))[0];
      if (!matches && below) {
        const amount = toMoney(total.minus(below));
        if (amount.greaterThanOrEqualTo(MIN_CLAIM) && amount.lessThan(total)) {
          out.push({
            key: `total:${inv.id}`, kind: 'invoice_math', invoiceId: inv.id, lineId: null, supplierName: inv.supplierName, amount,
            title: `Total ${formatMoney(total)}, but it adds up to ${formatMoney(below)}`,
            detail: `Invoice ${num(inv)} (${day(inv)}) totals ${formatMoney(total)}, but its lines, charges and tax add up to ${formatMoney(below)}: ${formatMoney(amount)} more than the items listed.`,
          });
        }
      }
    }
  }

  // 4. Possible double charge: two approved invoices from the same supplier with the same invoice number, or the same
  //    date and total and number of lines. The later upload is the one to ask about.
  const firstSeen = new Map<string, ClaimInvoice>();
  for (const inv of [...sorted].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
    if (!inv.supplierKey || !inv.total?.greaterThan(0)) continue;
    const keys = [
      ...(normNo(inv.invoiceNumber) ? [`no|${inv.supplierKey}|${normNo(inv.invoiceNumber)}`] : []),
      `same|${inv.supplierKey}|${inv.invoiceDate}|${toMoney(inv.total).toFixed(2)}|${(linesBy.get(inv.id) ?? []).length}`,
    ];
    const earlier = keys.map((k) => firstSeen.get(k)).find(Boolean);
    if (earlier && inv.invoiceDate! >= since) {
      const amount = toMoney(inv.total);
      const sameNo = normNo(inv.invoiceNumber) && normNo(inv.invoiceNumber) === normNo(earlier.invoiceNumber);
      out.push({
        key: `dup:${inv.id}`, kind: 'duplicate', invoiceId: inv.id, lineId: null, supplierName: inv.supplierName, amount,
        title: sameNo ? `Invoice ${num(inv)} appears twice` : `Same date, total and items as invoice ${num(earlier)}`,
        detail: `${sameNo ? `Invoice ${num(inv)} has the same number as` : `Invoice ${num(inv)} has the same date, total (${formatMoney(amount)}) and number of lines as`} invoice ${num(earlier)} (${day(earlier)}). We were charged for both, so please credit this one (${formatMoney(amount)}).`,
        hint: 'Only ask if you were really charged twice. If it’s the same paper uploaded twice, delete one copy in MiseView instead.',
      });
    }
    for (const k of keys) if (!firstSeen.has(k)) firstSeen.set(k, inv);
  }

  return out.sort((a, b) => b.amount.comparedTo(a.amount));
}

/** A short or damaged item the kitchen marked on delivery: quantity × the unit price printed on the invoice. */
export function shortClaim(inv: ClaimInvoice, l: ClaimLine, quantity: D, kind: 'short' | 'damaged'): Problem | { error: string } {
  if (l.kind !== 'product' || !l.unitPrice?.greaterThan(0)) return { error: 'This line has no unit price, so MiseView can’t work out the credit.' };
  if (!quantity.greaterThan(0)) return { error: 'Enter how many were short or damaged.' };
  if (l.quantity && quantity.greaterThan(l.quantity)) return { error: `The invoice has ${qtyText(l.quantity)}; enter that or fewer.` };
  const amount = toMoney(quantity.times(l.unitPrice));
  if (!amount.greaterThan(0)) return { error: 'That amount is too small to claim.' };
  const unit = l.quantityUnit ? ` ${l.quantityUnit.toLowerCase()}` : '';
  const what = kind === 'short' ? 'not delivered' : 'damaged or unusable';
  return {
    key: `${kind}:${l.id}`, kind, invoiceId: inv.id, lineId: l.id, supplierName: inv.supplierName, amount,
    title: `${l.description}: ${qtyText(quantity)}${unit} ${what}`,
    detail: `On invoice ${num(inv)} (${day(inv)}), ${qtyText(quantity)}${unit} of ${l.description} ${kind === 'short' ? 'was charged but not delivered' : 'arrived damaged or unusable'}: ${qtyText(quantity)} × ${formatUnitMoney(l.unitPrice)} = ${formatMoney(amount)}.`,
  };
}

export type DraftItem = { invoiceNumber: string | null; invoiceDate: string | null; detail: string; amount: D };

/** The credit request email, in the restaurant's voice. The restaurant sends it; MiseView never contacts suppliers. */
export function draftCreditEmail(o: { restaurant: string; supplierName: string | null; items: DraftItem[]; followUp?: boolean; firstAskedOn?: string | null }): { subject: string; body: string; total: D } {
  const total = o.items.reduce((s, i) => s.plus(i.amount), new Decimal(0));
  const items = [...o.items].sort((a, b) => (a.invoiceDate ?? '').localeCompare(b.invoiceDate ?? ''));
  const invoices = [...new Set(items.map((i) => (i.invoiceNumber ? `#${i.invoiceNumber}` : null)).filter(Boolean))];
  const subject = `${o.followUp ? 'Following up: ' : ''}Credit request${invoices.length ? ` – invoice${invoices.length > 1 ? 's' : ''} ${invoices.join(', ')}` : ''} (${formatMoney(total)})`;
  const lines = items.map((i, n) => `${n + 1}. ${i.detail}`);
  const body = [
    `Hi${o.supplierName ? ` ${o.supplierName} team` : ''},`,
    '',
    o.followUp
      ? `I’m following up on the credit I asked for${o.firstAskedOn ? ` on ${formatDate(o.firstAskedOn, { month: 'short', day: 'numeric' })}` : ''}. I haven’t seen it on a statement or invoice yet:`
      : `We found ${o.items.length === 1 ? 'a problem' : 'some problems'} on our invoice${invoices.length > 1 ? 's' : ''} and would like a credit:`,
    '',
    ...lines,
    '',
    `Total credit requested: ${formatMoney(total)}.`,
    '',
    'Please confirm, and let us know which invoice or statement the credit will appear on. Thank you.',
    '',
    o.restaurant,
  ].join('\n');
  return { subject, body, total: toMoney(total) };
}

export type CreditCandidate = { invoiceId: string; lineId: string | null; supplierKey: string | null; invoiceNumber: string | null; invoiceDate: string | null; amount: D };

/**
 * Credits that have arrived on later approved invoices (credit lines, negative product lines, or a whole credit memo
 * with a negative total), as positive amounts.
 */
export function creditCandidates(invoices: ClaimInvoice[], lines: ClaimLine[]): CreditCandidate[] {
  const invBy = new Map(invoices.map((i) => [i.id, i]));
  const out: CreditCandidate[] = [];
  for (const l of lines) {
    const inv = invBy.get(l.invoiceId);
    if (!inv || !l.lineTotal?.isNegative() || (l.kind !== 'credit' && l.kind !== 'product')) continue;
    out.push({ invoiceId: inv.id, lineId: l.id, supplierKey: inv.supplierKey, invoiceNumber: inv.invoiceNumber, invoiceDate: inv.invoiceDate, amount: toMoney(l.lineTotal.abs()) });
  }
  for (const inv of invoices) {
    if (inv.total?.isNegative()) out.push({ invoiceId: inv.id, lineId: null, supplierKey: inv.supplierKey, invoiceNumber: inv.invoiceNumber, invoiceDate: inv.invoiceDate, amount: toMoney(inv.total.abs()) });
  }
  return out;
}

export type WaitingClaim = { id: string; supplierKey: string | null; amount: D; invoiceDate: string | null; invoiceId: string };

/**
 * For each claim waiting on the supplier, a credit of exactly that amount (to the cent) from the same supplier on an
 * invoice dated on or after the claim's invoice. Each credit is offered to one claim only; never applied automatically.
 */
export function matchCredits(waiting: WaitingClaim[], credits: CreditCandidate[], usedCreditKeys: Set<string> = new Set()): Map<string, CreditCandidate> {
  const out = new Map<string, CreditCandidate>();
  const used = new Set(usedCreditKeys);
  const ckey = (c: CreditCandidate) => `${c.invoiceId}:${c.lineId ?? ''}`;
  for (const w of [...waiting].sort((a, b) => (a.invoiceDate ?? '').localeCompare(b.invoiceDate ?? ''))) {
    const c = credits
      .filter((c) => !used.has(ckey(c)) && c.supplierKey && c.supplierKey === w.supplierKey && c.invoiceId !== w.invoiceId
        && (!w.invoiceDate || !c.invoiceDate || c.invoiceDate >= w.invoiceDate) && c.amount.minus(w.amount).abs().lessThan(CENT))
      .sort((a, b) => (a.invoiceDate ?? '').localeCompare(b.invoiceDate ?? ''))[0];
    if (c) { out.set(w.id, c); used.add(ckey(c)); }
  }
  return out;
}

/** Days a request has been waiting, and whether it's time to follow up (14 days). */
export function waitingDays(requestedAt: string, today: string): { days: number; followUp: boolean } {
  const days = Math.max(0, Math.floor((Date.parse(`${today}T12:00:00Z`) - Date.parse(requestedAt)) / 86_400_000));
  return { days, followUp: days >= 14 };
}

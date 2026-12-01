// Invoice consistency checks and unit-cost calculation. Pure functions, no I/O, no AI.
// The AI transcribes; these functions decide whether the numbers add up.
import { Decimal, toMoney, type Decimal as D } from './decimal';
import { normalizeUnit, type UnitCode } from './units';

export type LineKind = 'product' | 'fee' | 'credit' | 'tax' | 'other';

export type LineInput = {
  kind: LineKind;
  quantity: D | null;
  unitPrice: D | null;
  lineTotal: D | null;
  packCount: D | null;
  packSize: D | null;
  packUnit: string | null;
  quantityUnit: string | null;
  catchWeight: boolean;
  confidence: 'high' | 'medium' | 'low';
};

export type LineFlag =
  | 'math_mismatch'      // quantity x unit price doesn't equal the line total
  | 'missing_total'
  | 'missing_quantity'
  | 'missing_price'
  | 'unknown_pack'       // can't work out how many usable units are in what was bought
  | 'low_confidence'
  | 'negative_product';  // a product line with a negative amount (probably a credit)

export type InvoiceFlag =
  | 'subtotal_mismatch'  // lines don't add up to the printed subtotal
  | 'total_mismatch'     // subtotal + tax (+ fees) doesn't equal the printed total
  | 'missing_total'
  | 'no_lines'
  | 'future_date'
  | 'missing_date'       // needed to place the invoice in the right month; never guessed
  | 'possible_duplicate'
  | 'not_an_invoice';

// A line total may differ from qty x price by rounding to the cent; allow one cent
// (or half a cent per unit for large quantities priced to fractions of a cent).
function lineTolerance(qty: D): D {
  return Decimal.max(new Decimal('0.01'), qty.abs().times('0.005'));
}

export function checkLine(l: LineInput): LineFlag[] {
  const flags: LineFlag[] = [];
  if (l.lineTotal === null) flags.push('missing_total');
  if (l.kind === 'product') {
    if (l.quantity === null) flags.push('missing_quantity');
    if (l.unitPrice === null) flags.push('missing_price');
    if (l.quantity && l.unitPrice && l.lineTotal) {
      const expected = l.quantity.times(l.unitPrice);
      if (expected.minus(l.lineTotal).abs().greaterThan(lineTolerance(l.quantity))) flags.push('math_mismatch');
    }
    if (l.lineTotal && l.lineTotal.isNegative()) flags.push('negative_product');
    if (purchaseUnit(l) === null) flags.push('unknown_pack');
  }
  if (l.confidence === 'low') flags.push('low_confidence');
  return flags;
}

/**
 * What one billed unit contains, in a measurable unit.
 * - Catch weight (billed per lb/kg): the billed unit itself, e.g. 1 lb.
 * - Billed per measurable unit (qty unit "LB", "EA"): 1 of that unit.
 * - Billed per case/bag: pack_count x pack_size pack_unit, e.g. 4 x 1 gal = 4 gal.
 */
export function purchaseUnit(l: Pick<LineInput, 'catchWeight' | 'quantityUnit' | 'packCount' | 'packSize' | 'packUnit'>):
  { amount: D; unit: UnitCode } | null {
  const qtyUnit = normalizeUnit(l.quantityUnit);
  if (l.catchWeight) {
    return qtyUnit ? { amount: new Decimal(1), unit: qtyUnit } : null;
  }
  const packUnit = normalizeUnit(l.packUnit);
  if (packUnit && l.packSize && l.packSize.greaterThan(0)) {
    const count = l.packCount && l.packCount.greaterThan(0) ? l.packCount : new Decimal(1);
    return { amount: count.times(l.packSize), unit: packUnit };
  }
  if (qtyUnit) return { amount: new Decimal(1), unit: qtyUnit };
  return null;
}

/**
 * Count pack printed in the item name: a number followed by CT / PK / PC / PCS / COUNT (e.g. "BRIOCHE BUNS 12CT",
 * "CLUB 60 PCS", "SHEET PAN 2PK"), or "CASE OF 60". Returns the pack as N each. Returns null when there is no such
 * pack or when the name has two different counts (ambiguous, e.g. "4/12CT"); then the reviewer fills it in.
 * Deterministic reading of printed text, never a guess.
 */
export function countPackFromName(description: string): { packSize: D; packUnit: 'EA'; packText: string } | null {
  const found = new Map<string, string>();
  const re = /(?<![\d./])(\d{1,4})\s*-?\s*(CT|CNT|COUNT|PK|PACK|PC|PCS|PIECES?)(?![A-Z])/gi;
  for (const m of description.matchAll(re)) found.set(m[1], m[0].trim());
  for (const m of description.matchAll(/\bCASE\s+OF\s+(\d{1,4})\b/gi)) found.set(m[1], m[0].trim());
  if (/\d\s*\/\s*\d/.test(description)) return null; // "4/12CT", "6/#10": nested packs are left to the reader
  if (found.size !== 1) return null;
  const [[n, text]] = [...found.entries()];
  const size = new Decimal(n);
  return size.greaterThan(0) ? { packSize: size, packUnit: 'EA', packText: text } : null;
}

/** Cost of one unit (e.g. per lb, per gal, per each) from the printed unit price. Null if unknown. */
export function unitCost(l: LineInput): { cost: D; unit: UnitCode } | null {
  if (l.kind !== 'product' || !l.unitPrice) return null;
  const pu = purchaseUnit(l);
  if (!pu || pu.amount.isZero()) return null;
  return { cost: l.unitPrice.dividedBy(pu.amount), unit: pu.unit };
}

export type HeaderInput = {
  subtotal: D | null;
  tax: D | null;
  total: D | null;
  invoiceDate: string | null; // YYYY-MM-DD
};

export function checkInvoice(h: HeaderInput, lines: LineInput[], today: string): InvoiceFlag[] {
  const flags: InvoiceFlag[] = [];
  if (lines.length === 0) flags.push('no_lines');
  if (h.total === null) flags.push('missing_total');

  const sum = (pred: (l: LineInput) => boolean) =>
    lines.filter(pred).reduce((acc, l) => (l.lineTotal ? acc.plus(l.lineTotal) : acc), new Decimal(0));
  const goods = sum((l) => l.kind === 'product' || l.kind === 'credit');
  const charges = sum((l) => l.kind === 'fee' || l.kind === 'other');
  const taxLines = sum((l) => l.kind === 'tax');
  const cent = new Decimal('0.01');

  // Subtotal may or may not include fees depending on the supplier; accept either.
  if (h.subtotal !== null && lines.length > 0) {
    const okGoods = toMoney(goods).minus(h.subtotal).abs().lessThanOrEqualTo(cent);
    const okAll = toMoney(goods.plus(charges)).minus(h.subtotal).abs().lessThanOrEqualTo(cent);
    if (!okGoods && !okAll) flags.push('subtotal_mismatch');
  }
  if (h.total !== null && lines.length > 0) {
    const tax = h.tax ?? taxLines;
    const candidates = [
      goods.plus(charges).plus(tax),
      goods.plus(charges).plus(taxLines),
      h.subtotal ? h.subtotal.plus(tax) : null,
      h.subtotal ? h.subtotal.plus(charges).plus(tax) : null,
    ].filter((x): x is D => x !== null);
    if (!candidates.some((c) => toMoney(c).minus(h.total!).abs().lessThanOrEqualTo(cent))) flags.push('total_mismatch');
  }
  if (h.invoiceDate && h.invoiceDate > today) flags.push('future_date');
  if (!h.invoiceDate) flags.push('missing_date');
  return flags;
}

export const LINE_FLAG_TEXT: Record<LineFlag, string> = {
  math_mismatch: 'Quantity × price doesn’t match the line total',
  missing_total: 'Line total missing',
  missing_quantity: 'Quantity missing',
  missing_price: 'Price missing',
  unknown_pack: 'Pack size unclear, so unit cost can’t be calculated',
  low_confidence: 'Hard to read; please check',
  negative_product: 'Negative amount on a product line',
};

export const INVOICE_FLAG_TEXT: Record<InvoiceFlag, string> = {
  subtotal_mismatch: 'Line items don’t add up to the subtotal',
  total_mismatch: 'Subtotal, tax and charges don’t add up to the total',
  missing_total: 'Invoice total missing',
  no_lines: 'No line items found',
  future_date: 'Invoice date is in the future',
  missing_date: 'No invoice date found. Add it so this invoice counts in the right month',
  possible_duplicate: 'This may be a duplicate of an invoice you already uploaded',
  not_an_invoice: 'This doesn’t look like a supplier invoice',
};

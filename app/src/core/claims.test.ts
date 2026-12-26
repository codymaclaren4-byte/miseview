import { describe, expect, it } from 'vitest';
import { Decimal } from './decimal';
import { creditCandidates, draftCreditEmail, findProblems, matchCredits, shortClaim, waitingDays, type ClaimInvoice, type ClaimLine } from './claims';

// Synthetic invoices from one made-up supplier.
const d = (v: string | number) => new Decimal(v);
let n = 0;
const inv = (date: string, o: Partial<ClaimInvoice> = {}): ClaimInvoice => ({
  id: `inv-${++n}`, supplierKey: 'acme', supplierName: 'Acme Foods', invoiceNumber: String(1000 + n), invoiceDate: date,
  subtotal: null, tax: null, total: null, createdAt: `${date}T10:00:00Z`, ...o,
});
const line = (i: ClaimInvoice, o: Partial<ClaimLine> = {}): ClaimLine => ({
  id: `${i.id}-l${o.position ?? 0}`, invoiceId: i.id, position: 0, kind: 'product', description: 'CHICKEN BREAST 4/10#', itemCode: '55021',
  ingredientId: 'chicken', quantity: d(2), quantityUnit: 'CS', unitPrice: d(80), lineTotal: d(160), packText: '4/10#', catchWeight: false, ...o,
});
const withTotals = (i: ClaimInvoice, ls: ClaimLine[]) => { const t = ls.reduce((s, l) => s.plus(l.lineTotal ?? 0), d(0)); i.total = t; return ls; };

describe('supplier credit recovery: finding problems', () => {
  it('flags a quiet price rise after two orders at the same price, and asks for the difference', () => {
    const a = inv('2026-11-02'), b = inv('2026-11-09'), c = inv('2026-11-16');
    const lines = [...withTotals(a, [line(a)]), ...withTotals(b, [line(b)]), ...withTotals(c, [line(c, { unitPrice: d('86.50'), lineTotal: d(173) })])];
    const p = findProblems([a, b, c], lines, '2026-11-01');
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ kind: 'price_up', key: `price:${c.id}-l0`, invoiceId: c.id });
    expect(p[0].amount.toFixed(2)).toBe('13.00');   // 2 cases × $6.50
    expect(p[0].detail).toContain('please credit the difference');
    expect(p[0].hint).toContain('didn’t agree');
  });

  it('doesn’t flag market-price items whose price moves every order, or small rises', () => {
    const a = inv('2026-11-02'), b = inv('2026-11-09'), c = inv('2026-11-16'), e = inv('2026-11-23');
    const lines = [line(a, { unitPrice: d(78) }), line(b, { unitPrice: d(80) }), line(c, { unitPrice: d(84) }),   // not stable: no flag
      line(e, { unitPrice: d('85.20') })];                                                                          // +1.4 %: too small
    expect(findProblems([a, b, c, e], lines, '2026-11-01').filter((p) => p.kind === 'price_up')).toHaveLength(0);
  });

  it('never compares a case price with a per-pound price, or two different suppliers', () => {
    const a = inv('2026-11-02'), b = inv('2026-11-09'), c = inv('2026-11-16', { supplierKey: 'other' });
    const e = inv('2026-11-23');
    const lines = [line(a), line(b), line(c, { unitPrice: d(95) }), line(e, { quantityUnit: 'LB', packText: null, unitPrice: d('2.30'), catchWeight: true })];
    expect(findProblems([a, b, c, e], lines, '2026-11-01').filter((p) => p.kind === 'price_up')).toHaveLength(0);
  });

  it('flags a line charged more than quantity × price (never an undercharge)', () => {
    const a = inv('2026-11-02');
    const lines = [line(a, { lineTotal: d('168.00') }), line(a, { id: 'under', position: 1, itemCode: '2', lineTotal: d('150.00') })];
    const p = findProblems([a], lines, '2026-11-01').filter((x) => x.kind === 'line_math');
    expect(p).toHaveLength(1);
    expect(p[0].amount.toFixed(2)).toBe('8.00');
    expect(p[0].detail).toContain('2 × $80.00 = $160.00');
  });

  it('flags an invoice total above its lines, charges and tax', () => {
    const a = inv('2026-11-02', { total: d('185.00'), tax: d('0') });
    const lines = [line(a), line(a, { id: 'fee', position: 1, kind: 'fee', description: 'FUEL SURCHARGE', lineTotal: d('5.00'), quantity: null, unitPrice: null })];
    const p = findProblems([a], lines, '2026-11-01').filter((x) => x.kind === 'invoice_math');
    expect(p).toHaveLength(1);
    expect(p[0].amount.toFixed(2)).toBe('20.00');   // 185 − (160 + 5)
  });

  it('accepts totals that add up (including a printed subtotal), to the cent', () => {
    const a = inv('2026-11-02', { total: d('172.80'), subtotal: d('160.00'), tax: d('12.80') });
    expect(findProblems([a], [line(a)], '2026-11-01')).toHaveLength(0);
  });

  it('flags a second invoice with the same number from the same supplier', () => {
    const a = inv('2026-11-02', { invoiceNumber: 'INV-0042' }), b = inv('2026-11-02', { invoiceNumber: 'inv 42', createdAt: '2026-11-03T09:00:00Z' });
    const lines = [...withTotals(a, [line(a)]), ...withTotals(b, [line(b)])];
    const p = findProblems([a, b], lines, '2026-11-01').filter((x) => x.kind === 'duplicate');
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ invoiceId: b.id, key: `dup:${b.id}` });
    expect(p[0].hint).toContain('same paper uploaded twice');
    expect(p[0].detail).not.toContain('MiseView');
  });

  it('only suggests problems on invoices dated on or after the start date', () => {
    const a = inv('2026-10-02');
    expect(findProblems([a], [line(a, { lineTotal: d(170) })], '2026-11-01')).toHaveLength(0);
  });

  it('works out short and damaged deliveries from the printed unit price', () => {
    const a = inv('2026-11-02');
    const p = shortClaim(a, line(a), d(1), 'short');
    expect('error' in p).toBe(false);
    if (!('error' in p)) { expect(p.amount.toFixed(2)).toBe('80.00'); expect(p.key).toBe(`short:${a.id}-l0`); }
    expect('error' in shortClaim(a, line(a), d(3), 'short')).toBe(true);    // more than invoiced
    expect('error' in shortClaim(a, line(a, { unitPrice: null }), d(1), 'damaged')).toBe(true);
  });
});

describe('supplier credit recovery: the request and the credit', () => {
  it('drafts the email with every item and the exact total', () => {
    const e = draftCreditEmail({ restaurant: 'Test Kitchen', supplierName: 'Acme Foods', items: [
      { invoiceNumber: '1001', invoiceDate: '2026-11-02', detail: 'Line A was $8.00 too much.', amount: d('8.00') },
      { invoiceNumber: '1002', invoiceDate: '2026-11-09', detail: 'One case short.', amount: d('80.00') },
    ] });
    expect(e.subject).toBe('Credit request – invoices #1001, #1002 ($88.00)');
    expect(e.body).toContain('1. Line A was $8.00 too much.');
    expect(e.body).toContain('Total credit requested: $88.00.');
    expect(e.body.trim().endsWith('Test Kitchen')).toBe(true);
    expect(draftCreditEmail({ restaurant: 'T', supplierName: null, items: [{ invoiceNumber: null, invoiceDate: null, detail: 'x', amount: d(5) }], followUp: true, firstAskedOn: '2026-11-03' }).subject).toBe('Following up: Credit request ($5.00)');
  });

  it('spots a credit of exactly the claimed amount from the same supplier, once', () => {
    const a = inv('2026-11-02'), cr = inv('2026-11-20'), other = inv('2026-11-21', { supplierKey: 'other' });
    const credits = creditCandidates([cr, other], [line(cr, { kind: 'credit', lineTotal: d('-13.00') }), line(other, { kind: 'credit', lineTotal: d('-8.00') })]);
    const m = matchCredits([
      { id: 'c1', supplierKey: 'acme', amount: d('13.00'), invoiceDate: a.invoiceDate, invoiceId: a.id },
      { id: 'c2', supplierKey: 'acme', amount: d('13.00'), invoiceDate: a.invoiceDate, invoiceId: a.id },   // same amount: credit used once
      { id: 'c3', supplierKey: 'acme', amount: d('8.00'), invoiceDate: a.invoiceDate, invoiceId: a.id },    // $8 credit is another supplier's
    ], credits);
    expect([...m.keys()]).toEqual(['c1']);
    expect(m.get('c1')!.invoiceId).toBe(cr.id);
  });

  it('counts days waiting and says when to follow up', () => {
    expect(waitingDays('2026-11-01T15:00:00Z', '2026-11-10')).toEqual({ days: 8, followUp: false });
    expect(waitingDays('2026-11-01T15:00:00Z', '2026-11-16')).toEqual({ days: 14, followUp: true });
  });
});

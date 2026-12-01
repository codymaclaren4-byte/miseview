import { describe, expect, it } from 'vitest';
import { Decimal, parseAmount, toDb } from './decimal';
import { convert, normalizeUnit } from './units';
import { checkInvoice, checkLine, countPackFromName, priceJump, purchaseUnit, unitCost, type LineInput } from './invoice';

const d = (s: string) => new Decimal(s);
const line = (p: Partial<LineInput>): LineInput => ({
  kind: 'product', quantity: d('1'), unitPrice: d('10'), lineTotal: d('10'),
  packCount: null, packSize: null, packUnit: null, quantityUnit: 'ea', catchWeight: false, confidence: 'high', ...p,
});

describe('parseAmount', () => {
  it.each([
    ['12.50', '12.5'], ['1,234.56', '1234.56'], ['$7.10', '7.1'], ['-3.00', '-3'], ['(3.00)', '-3'],
    ['3.00-', '-3'], ['4.25 CR', '-4.25'], ['.5', '0.5'], ['0', '0'], [42, '42'],
  ])('parses %s', (input, out) => expect(parseAmount(input)!.toString()).toBe(out));

  it.each([[''], ['abc'], ['1,23.4'], ['12.3.4'], ['1e5'], [null], [NaN], ['12 lb']] as [unknown][])(
    'rejects %s', (input) => expect(parseAmount(input)).toBeNull());

  it('never uses floating point: 0.1 + 0.2 is exactly 0.3', () => {
    expect(parseAmount('0.1')!.plus(parseAmount('0.2')!).toString()).toBe('0.3');
  });

  it('rounds half up for storage', () => {
    expect(toDb(d('2.345'), 2)).toBe('2.35');
    expect(toDb(d('-2.345'), 2)).toBe('-2.35');
    expect(toDb(null, 2)).toBeNull();
  });
});

describe('units', () => {
  it('normalizes printed units', () => {
    expect(normalizeUnit('LBS')).toBe('lb');
    expect(normalizeUnit('#')).toBe('lb');
    expect(normalizeUnit('Gal.')).toBe('gal');
    expect(normalizeUnit('FL OZ')).toBe('fl oz');
    expect(normalizeUnit('CT')).toBe('ea');
    expect(normalizeUnit('case')).toBeNull();
    expect(normalizeUnit(null)).toBeNull();
  });
  it('converts exactly within a dimension', () => {
    expect(convert(d('1'), 'lb', 'oz').toString()).toBe('16');
    expect(convert(d('1'), 'gal', 'qt').toString()).toBe('4');
    expect(convert(d('1'), 'kg', 'lb').toDecimalPlaces(6).toString()).toBe('2.204623');
    expect(convert(d('3'), 'tsp', 'tbsp').toString()).toBe('1');
    expect(convert(d('2'), 'dozen', 'ea').toString()).toBe('24');
  });
  it('refuses weight <-> volume without density', () => {
    expect(() => convert(d('1'), 'lb', 'cup')).toThrow(/density/);
  });
});

describe('unit cost', () => {
  it('case of 4 x 1 gal at $52 -> $13/gal', () => {
    const l = line({ quantityUnit: 'CS', unitPrice: d('52.00'), lineTotal: d('52.00'), packCount: d('4'), packSize: d('1'), packUnit: 'GAL' });
    expect(purchaseUnit(l)).toEqual({ amount: d('4'), unit: 'gal' });
    expect(unitCost(l)!.cost.toString()).toBe('13');
  });
  it('40 lb bag at $31.60 -> $0.79/lb', () => {
    const l = line({ quantityUnit: 'BAG', unitPrice: d('31.60'), lineTotal: d('31.60'), packSize: d('40'), packUnit: 'LB' });
    expect(unitCost(l)).toEqual({ cost: d('0.79'), unit: 'lb' });
  });
  it('catch weight billed per lb uses the printed price per lb', () => {
    const l = line({ quantity: d('11.38'), quantityUnit: 'LB', unitPrice: d('4.89'), lineTotal: d('55.65'), catchWeight: true });
    expect(unitCost(l)).toEqual({ cost: d('4.89'), unit: 'lb' });
    expect(checkLine(l)).toEqual([]); // 11.38 x 4.89 = 55.6482 -> 55.65
  });
  it('pack taken from the description ("BRIOCHE BUNS CASE OF 60", billed per case) -> $0.95/ea', () => {
    const l = line({ quantity: d('4'), quantityUnit: null, unitPrice: d('57.0000'), lineTotal: d('228.00'), packSize: d('60'), packUnit: 'EA' });
    expect(unitCost(l)).toEqual({ cost: d('0.95'), unit: 'ea' });
    expect(checkLine(l)).toEqual([]);
  });
  it('unknown pack -> no unit cost, flagged', () => {
    const l = line({ quantityUnit: 'CS', packSize: null, packUnit: null });
    expect(unitCost(l)).toBeNull();
    expect(checkLine(l)).toContain('unknown_pack');
  });
});

describe('unit cost: what the price is per (review findings)', () => {
  const L = (o: Partial<LineInput>): LineInput => ({ kind: 'product', quantity: null, unitPrice: null, lineTotal: null, packCount: null, packSize: null, packUnit: null, quantityUnit: null, catchWeight: false, confidence: 'high', ...o });
  it('billed per LB with a case size printed ("4/10#"): the price is per lb, not divided by 40', () => {
    const l = L({ quantity: new Decimal('78.4'), quantityUnit: 'LB', unitPrice: new Decimal('2.19'), lineTotal: new Decimal('171.70'), packCount: new Decimal(4), packSize: new Decimal(10), packUnit: 'LB' });
    expect(unitCost(l)).toEqual({ cost: new Decimal('2.19'), unit: 'lb' });
    expect(checkLine(l)).toEqual([]);
  });
  it('broken case: 3 EA of "4/1 GAL" at $15 each is $15 per gallon, flagged for a check', () => {
    const l = L({ quantity: new Decimal(3), quantityUnit: 'EA', unitPrice: new Decimal(15), lineTotal: new Decimal(45), packCount: new Decimal(4), packSize: new Decimal(1), packUnit: 'GAL' });
    expect(unitCost(l)!.cost.toString()).toBe('15');
    expect(unitCost(l)!.unit).toBe('gal');
    expect(checkLine(l)).toEqual(['broken_case']);
  });
  it('billed per case: pack applies as before (2 CS of 4/1 GAL at $52 = $13/gal)', () => {
    const l = L({ quantity: new Decimal(2), quantityUnit: 'CS', unitPrice: new Decimal(52), lineTotal: new Decimal(104), packCount: new Decimal(4), packSize: new Decimal(1), packUnit: 'GAL' });
    expect(unitCost(l)!.cost.toString()).toBe('13');
  });
  it('1 EA of a single pack ("12CT" bag, "50 LB" sack) is the whole pack', () => {
    expect(unitCost(L({ quantity: new Decimal(1), quantityUnit: 'EA', unitPrice: new Decimal('6.50'), packSize: new Decimal(12), packUnit: 'EA' }))!.cost.toFixed(4)).toBe('0.5417');
    expect(unitCost(L({ quantity: new Decimal(1), quantityUnit: 'EA', unitPrice: new Decimal('31.60'), packSize: new Decimal(50), packUnit: 'LB' }))!.cost.toFixed(3)).toBe('0.632');
  });
  it('eggs billed per dozen with a "15 DZ" case: the price is per dozen', () => {
    expect(unitCost(L({ quantity: new Decimal(30), quantityUnit: 'DZ', unitPrice: new Decimal('2.74'), packSize: new Decimal(15), packUnit: 'DZ' }))).toEqual({ cost: new Decimal('2.74'), unit: 'dozen' });
  });
  it('a $0 line (no charge) is flagged', () => {
    expect(checkLine(L({ quantity: new Decimal(1), quantityUnit: 'CS', unitPrice: new Decimal(0), lineTotal: new Decimal(0), packSize: new Decimal(10), packUnit: 'LB' }))).toEqual(['zero_price']);
  });
});

describe('count pack from the item name ("12CT" = pack of 12)', () => {
  const p = (s: string) => { const r = countPackFromName(s); return r ? `${r.packSize.toString()} ${r.packUnit}` : null; };
  it('reads a number followed by CT / PK / PCS / COUNT, or CASE OF n', () => {
    expect(p('BRIOCHE BUNS 12CT')).toBe('12 EA');
    expect(p('BRIOCHE 12 CT')).toBe('12 EA');
    expect(p('brioche buns 12ct')).toBe('12 EA');
    expect(p('CLUB CASE 60PCS')).toBe('60 EA');
    expect(p('HALF SHEET PAN 2PK')).toBe('2 EA');
    expect(p('BRIOCHE BUNS CASE OF 60')).toBe('60 EA');
    expect(p('CUP HOT 12OZ 1000CT')).toBe('1000 EA');
    expect(p('KAISER 24-CT')).toBe('24 EA');
  });
  it('stays out of the way when there is no count or it is ambiguous', () => {
    expect(p('CHKN BRST BNLS 10#')).toBeNull();
    expect(p('MAYO 4/1GAL')).toBeNull();
    expect(p('BUNS 4/12CT')).toBeNull();          // nested pack: left to the reader
    expect(p('ROLLS 12CT 2PK')).toBeNull();       // two different counts
    expect(p('KAISER ROLL 4.5IN')).toBeNull();
    expect(p('CTN MILK 1GAL')).toBeNull();        // "CT" not after a number
    expect(p('0CT')).toBeNull();
  });
  it('a $6.50 bag of 12CT brioche costs 0.5417 each', () => {
    const r = countPackFromName('BRIOCHE BUNS 12CT')!;
    const uc = unitCost({ kind: 'product', quantity: new Decimal(1), unitPrice: new Decimal('6.50'), lineTotal: new Decimal('6.50'), packCount: null,
      packSize: r.packSize, packUnit: r.packUnit, quantityUnit: 'EA', catchWeight: false, confidence: 'high' });
    expect(uc!.unit).toBe('ea');
    expect(uc!.cost.toFixed(4)).toBe('0.5417');
  });
});

describe('line checks', () => {
  it('flags arithmetic that does not add up', () => {
    expect(checkLine(line({ quantity: d('3'), unitPrice: d('10.00'), lineTotal: d('31.00') }))).toContain('math_mismatch');
  });
  it('accepts cent rounding', () => {
    expect(checkLine(line({ quantity: d('3'), unitPrice: d('3.333'), lineTotal: d('10.00') }))).not.toContain('math_mismatch');
  });
  it('flags missing values instead of inventing them', () => {
    const flags = checkLine(line({ quantity: null, unitPrice: null, lineTotal: null }));
    expect(flags).toEqual(expect.arrayContaining(['missing_quantity', 'missing_price', 'missing_total']));
  });
  it('fees are not checked for pack size', () => {
    expect(checkLine(line({ kind: 'fee', quantity: null, unitPrice: null, lineTotal: d('15'), quantityUnit: null }))).toEqual([]);
  });
});

describe('invoice checks', () => {
  const lines = [
    line({ lineTotal: d('52.00'), unitPrice: d('52.00') }),
    line({ lineTotal: d('31.60'), unitPrice: d('31.60') }),
    line({ kind: 'credit', lineTotal: d('-5.00'), quantity: null, unitPrice: null }),
    line({ kind: 'fee', lineTotal: d('12.00'), quantity: null, unitPrice: null }),
  ];
  it('consistent invoice has no flags (subtotal excludes fees)', () => {
    expect(checkInvoice({ subtotal: d('78.60'), tax: d('0'), total: d('90.60'), invoiceDate: '2026-11-28' }, lines, '2026-12-01')).toEqual([]);
  });
  it('consistent invoice has no flags (subtotal includes fees, tax added)', () => {
    expect(checkInvoice({ subtotal: d('90.60'), tax: d('7.25'), total: d('97.85'), invoiceDate: '2026-11-30' }, lines, '2026-12-01')).toEqual([]);
  });
  it('flags subtotal and total mismatches', () => {
    const f = checkInvoice({ subtotal: d('80.00'), tax: d('0'), total: d('99.00'), invoiceDate: '2026-11-30' }, lines, '2026-12-01');
    expect(f).toEqual(expect.arrayContaining(['subtotal_mismatch', 'total_mismatch']));
  });
  it('flags future dates, missing totals and empty invoices', () => {
    expect(checkInvoice({ subtotal: null, tax: null, total: null, invoiceDate: '2027-01-05' }, [], '2026-12-01'))
      .toEqual(expect.arrayContaining(['future_date', 'missing_total', 'no_lines']));
  });
  it('flags a missing date instead of guessing one', () => {
    expect(checkInvoice({ subtotal: d('78.60'), tax: d('0'), total: d('90.60'), invoiceDate: null }, lines, '2026-12-01')).toEqual(['missing_date']);
  });
});

describe('priceJump', () => {

  it('flags a price ten times the last one, or a tenth of it', () => {
    expect(priceJump(d('45'), d('4.5'))).toMatchObject({ direction: 'up' });
    expect(priceJump(d('0.45'), d('4.5'))!.times.toString()).toBe('10');
  });
  it('leaves normal price moves alone, and missing prices', () => {
    expect(priceJump(d('5.40'), d('4.50'))).toBeNull();
    expect(priceJump(d('2'), d('4.50'))).toBeNull();
    expect(priceJump(null, d('4.50'))).toBeNull();
    expect(priceJump(d('1'), d('0'))).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { Decimal } from './decimal';
import { allocate, countsInSales, eventTotals, invoiceNumber, parseInput, shownStatus, statusAfterPayments, type EventTotalsIn } from './events';

const d = (s: string | number) => new Decimal(String(s));
const str = (x: Decimal) => x.toFixed(2);
const base = (over: Partial<EventTotalsIn> = {}): EventTotalsIn => ({
  lines: [], discount: null, servicePct: null, serviceTaxable: false, taxPct: null, gratuity: null, payments: [], ...over,
});

describe('event invoice totals', () => {
  it('rehearsal dinner: per-person food, bar tab, room fee, service, tax, gratuity, deposit (synthetic)', () => {
    const t = eventTotals(base({
      lines: [
        { quantity: d(40), unitPrice: d('65.00'), category: 'food', taxable: true },      // 2,600.00
        { quantity: d(1), unitPrice: d('850.00'), category: 'alcohol', taxable: true },   //   850.00
        { quantity: d(1), unitPrice: d('300.00'), category: 'not_sales', taxable: false }, //   300.00 room fee
      ],
      discount: { kind: 'amount', value: d('150') },
      servicePct: d(20), serviceTaxable: false, taxPct: d('8.875'),
      gratuity: { kind: 'amount', value: d('200') },
      payments: [d('1000'), d('500.50')],
    }));
    expect(str(t.subtotal)).toBe('3750.00');
    expect(str(t.discount)).toBe('150.00');
    // 150 spread 2600:850:300 → 104.00 / 34.00 / 12.00
    expect(t.lines.map((l) => str(l.discount))).toEqual(['104.00', '34.00', '12.00']);
    expect(t.lines.map((l) => str(l.net))).toEqual(['2496.00', '816.00', '288.00']);
    expect(str(t.service)).toBe('720.00');           // 20% of 3,600
    expect(str(t.taxableBase)).toBe('3312.00');      // food + bar (room fee not taxable, service not taxable)
    expect(str(t.tax)).toBe('293.94');               // 3,312 × 8.875% = 293.94
    expect(str(t.gratuity)).toBe('200.00');
    expect(str(t.total)).toBe('4813.94');            // 3,600 + 720 + 293.94 + 200
    expect(str(t.paid)).toBe('1500.50');
    expect(str(t.balance)).toBe('3313.44');
    // Sales: food and bar at their net; room fee + service charge are not sales; tax and gratuity are never sales.
    expect([str(t.sales.food), str(t.sales.alcohol), str(t.sales.not_sales)]).toEqual(['2496.00', '816.00', '1008.00']);
  });

  it('percent discount, taxable service charge, percent gratuity', () => {
    const t = eventTotals(base({
      lines: [{ quantity: d('12.5'), unitPrice: d('19.99'), category: 'food', taxable: true }], // 249.875 → 249.88
      discount: { kind: 'percent', value: d(10) }, servicePct: d(18), serviceTaxable: true, taxPct: d(7), gratuity: { kind: 'percent', value: d(15) },
    }));
    expect(str(t.subtotal)).toBe('249.88');
    expect(str(t.discount)).toBe('24.99');   // 24.988 → 24.99
    expect(str(t.service)).toBe('40.48');    // 18% of 224.89 = 40.4802
    expect(str(t.tax)).toBe('18.58');        // 7% of 265.37 = 18.5759
    expect(str(t.gratuity)).toBe('33.73');   // 15% of 224.89 = 33.7335
    expect(str(t.total)).toBe('317.68');
    expect(str(t.balance)).toBe('317.68');
  });

  it('a discount never goes over the subtotal, and an empty invoice is all zeros', () => {
    const t = eventTotals(base({ lines: [{ quantity: d(1), unitPrice: d(50), category: 'food', taxable: false }], discount: { kind: 'amount', value: d(80) } }));
    expect(str(t.discount)).toBe('50.00');
    expect(str(t.total)).toBe('0.00');
    const e = eventTotals(base());
    expect([str(e.subtotal), str(e.total), str(e.balance)]).toEqual(['0.00', '0.00', '0.00']);
  });

  it('overpaying shows a negative balance (credit), not a hidden one', () => {
    const t = eventTotals(base({ lines: [{ quantity: d(1), unitPrice: d(100), category: 'food', taxable: false }], payments: [d('120')] }));
    expect(str(t.balance)).toBe('-20.00');
  });

  it('allocation always adds up exactly to the cent', () => {
    const parts = allocate(d('100.00'), [d(1), d(1), d(1)]);
    expect(parts.map(str)).toEqual(['33.34', '33.33', '33.33']);
    expect(str(parts.reduce((a, p) => a.plus(p), d(0)))).toBe('100.00');
    expect(allocate(d('0.05'), [d(0), d(3), d(1)]).map(str)).toEqual(['0.00', '0.04', '0.01']);
    expect(allocate(d(10), [d(0), d(0)]).map(str)).toEqual(['0.00', '0.00']);
  });

  it('no floating-point drift on many small lines', () => {
    const lines = Array.from({ length: 30 }, () => ({ quantity: d(1), unitPrice: d('0.10'), category: 'food' as const, taxable: true }));
    const t = eventTotals(base({ lines, taxPct: d(10) }));
    expect(str(t.subtotal)).toBe('3.00');
    expect(str(t.tax)).toBe('0.30');
  });
});

describe('event invoice status', () => {
  const T = d(100);
  it('overdue and partly paid are worked out from due date and payments', () => {
    expect(shownStatus('sent', '2026-12-01', '2026-12-20', T, d(0))).toBe('overdue');
    expect(shownStatus('sent', '2026-12-31', '2026-12-20', T, d(40))).toBe('partly_paid');
    expect(shownStatus('sent', '2026-12-31', '2026-12-20', T, d(0))).toBe('sent');
    expect(shownStatus('draft', '2026-12-01', '2026-12-20', T, d(0))).toBe('draft');
    expect(shownStatus('void', '2026-12-01', '2026-12-20', T, d(0))).toBe('void');
  });
  it('payments move sent ↔ paid; drafts and void stay', () => {
    expect(statusAfterPayments('sent', T, d(100))).toBe('paid');
    expect(statusAfterPayments('paid', T, d(99.99))).toBe('sent');
    expect(statusAfterPayments('draft', T, d(100))).toBe('draft');
    expect(statusAfterPayments('void', T, d(100))).toBe('void');
  });
  it('only issued invoices count in sales', () => {
    expect([countsInSales('draft'), countsInSales('sent'), countsInSales('paid'), countsInSales('void')]).toEqual([false, true, true, false]);
  });
  it('invoice numbers', () => {
    expect(invoiceNumber('EV-', 7)).toBe('EV-0007');
    expect(invoiceNumber('', 12345)).toBe('12345');
  });
});

describe('form input', () => {
  it('reads amounts strictly', () => {
    expect((parseInput('$1,250.00', 'money') as Decimal).toFixed(2)).toBe('1250.00');
    expect((parseInput('20%', 'percent') as Decimal).toFixed()).toBe('20');
    expect(parseInput('', 'money')).toBeNull();
    expect(parseInput('abc', 'money')).toHaveProperty('error');
    expect(parseInput('-5', 'money')).toHaveProperty('error');
    expect(parseInput('101', 'percent')).toHaveProperty('error');
    expect(parseInput('1.005', 'money')).toHaveProperty('error');
    expect((parseInput('8.875', 'percent') as Decimal).toFixed()).toBe('8.875');
  });
});

describe('event sales in the weekly P&L', () => {
  it('count by category, are never "unmatched", and food cost % stays over food sales (hand-checked)', async () => {
    const { computeWeek } = await import('./costing');
    const { isEventItemKey } = await import('./events');
    const id = '3f0c5a8e-1111-4222-8333-944445555666';
    expect(isEventItemKey(`event:${id}:food`)).toBe(true);
    expect(isEventItemKey('event: rehearsal dinner')).toBe(false);
    // POS: $1,000 unmatched food. Event: food $2,496, bar $816, room fee + service $1,008. Food purchases $1,048.
    const w = computeWeek({
      sales: [
        { menuItemId: null, itemName: 'Lemonade', quantity: d(1), netSales: d('1000.00') },
        { menuItemId: null, itemName: 'Event EV-0001 · food', quantity: d(1), netSales: d('2496.00'), category: 'food', fromEvent: true },
        { menuItemId: null, itemName: 'Event EV-0001 · bar drinks', quantity: d(1), netSales: d('816.00'), category: 'alcohol', fromEvent: true },
        { menuItemId: null, itemName: 'Event EV-0001 · not sales', quantity: d(1), netSales: d('1008.00'), category: 'not_sales', fromEvent: true },
      ],
      purchases: d('1048.00'), menu: new Map(), ongoing: [], ctx: { recipes: new Map(), ingredients: new Map(), prices: new Map() },
    });
    expect(str(w.foodSales)).toBe('3496.00');
    expect(str(w.alcoholSales)).toBe('816.00');
    expect(str(w.notSales)).toBe('1008.00');
    expect(str(w.eventSales)).toBe('4320.00');
    expect(w.unmatchedSales.map((u) => u.itemName)).toEqual(['Lemonade']);
    expect(w.actualFoodCostPct!.toFixed(2)).toBe('29.98'); // 1,048 / 3,496
  });
});

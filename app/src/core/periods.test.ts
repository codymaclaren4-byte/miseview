import { describe, expect, it } from 'vitest';
import { Decimal } from './decimal';
import { daysIncl, fillBeforeFirst, toDatePeriods, toDateResult, withEstimates } from './periods';

describe('week, month and year to date', () => {
  it('ranges end today and start at the restaurant’s week start, the 1st and Jan 1', () => {
    // Wednesday 2026-12-02
    expect(toDatePeriods('2026-12-02', 1).map((p) => [p.key, p.from, p.to])).toEqual([
      ['week', '2026-11-30', '2026-12-02'], ['month', '2026-12-01', '2026-12-02'], ['year', '2026-01-01', '2026-12-02'],
    ]);
    expect(toDatePeriods('2026-12-02', 0)[0].from).toBe('2026-11-29'); // Sunday-start week
    expect(toDatePeriods('2026-11-30', 1)[0].from).toBe('2026-11-30'); // on the first day of the week
  });

  it('left after food cost = food sales − (food purchases − stock out); bar and non-food excluded', () => {
    const r = toDateResult({
      categoryRows: [
        { group_kind: 'category', group_key: 'meat', amount: '1200.00' },
        { group_kind: 'category', group_key: 'produce', amount: '300.00' },
        { group_kind: 'category', group_key: 'alcohol', amount: '400.00' },
        { group_kind: 'category', group_key: 'packaging', amount: '50.00' },
        { group_kind: 'total', group_key: 'total', amount: '1950.00', invoice_count: 6 },
        { group_kind: 'supplier', group_key: 'x', amount: '1950.00' },
      ],
      salesRows: [{ food_sales: '4000.00', line_count: 30 }, { food_sales: '1000.00', line_count: 5 }],
      stockOutFood: new Decimal('100'),
    });
    expect([r.foodCost!.toFixed(2), r.sales!.toFixed(2), r.left!.toFixed(2), r.pct!.toFixed(1), r.invoices]).toEqual(['1400.00', '5000.00', '3600.00', '28.0', 6]);
  });

  it('no sales imported: sales and left are unknown, never $0', () => {
    const r = toDateResult({ categoryRows: [{ group_kind: 'total', group_key: 'total', amount: '80', invoice_count: 1 }, { group_kind: 'category', group_key: 'meat', amount: '80' }], salesRows: [], stockOutFood: new Decimal(0) });
    expect([r.sales, r.left, r.pct, r.foodCost!.toFixed()]).toEqual([null, null, null, '80']);
  });

  it('no invoices approved: food cost is unknown, not $0, so nothing looks like free food', () => {
    const r = toDateResult({ categoryRows: [], salesRows: [{ food_sales: '1221.00', line_count: 17 }], stockOutFood: new Decimal(0) });
    expect([r.foodCost, r.left, r.pct, r.sales!.toFixed(2)]).toEqual([null, null, null, '1221.00']);
  });
});

describe('all time and estimates for days before the first invoice or sale', () => {
  const today = '2026-12-02';
  const D = (v: string) => new Decimal(v);

  it('all time is a fourth period from the opening date (or today when the date is missing or in the future)', () => {
    expect(toDatePeriods(today, 1, '2024-03-15').map((p) => p.key)).toEqual(['week', 'month', 'year', 'all']);
    expect(toDatePeriods(today, 1, '2024-03-15')[3]).toEqual({ key: 'all', label: 'All time', from: '2024-03-15', to: today });
    expect(toDatePeriods(today, 1, null)[3].from).toBe(today);
    expect(toDatePeriods(today, 1, '2027-01-01')[3].from).toBe(today);
    expect(toDatePeriods(today, 1)).toHaveLength(3);
    expect([daysIncl('2026-01-01', '2026-12-31'), daysIncl('2026-12-02', '2026-12-02'), daysIncl('2026-12-03', '2026-12-02')]).toEqual([365, 1, 0]);
  });

  it('year to date: days before the first invoice are filled at the average per day since then; real data unchanged', () => {
    // First invoice Oct 3; Oct 3 – Dec 2 = 61 days, $6,100 food cost = $100/day. Jan 1 – Oct 2 = 275 days missing.
    const f = fillBeforeFirst({ actual: D('6100'), period: { from: '2026-01-01', to: today }, openedOn: null, first: '2026-10-03', historyTotal: D('6100'), today });
    expect([f.value!.toFixed(2), f.fill!.from, f.fill!.to, f.fill!.days, f.fill!.perDay.toFixed(2), f.tooShort]).toEqual(['33600.00', '2026-01-01', '2026-10-02', 275, '100.00', false]);
  });

  it('never estimates before the opening date, and nothing when the data already covers the period', () => {
    const opened = fillBeforeFirst({ actual: D('6100'), period: { from: '2026-01-01', to: today }, openedOn: '2026-09-23', first: '2026-10-03', historyTotal: D('6100'), today });
    expect([opened.value!.toFixed(2), opened.fill!.from, opened.fill!.days]).toEqual(['7100.00', '2026-09-23', 10]);
    const openedLater = fillBeforeFirst({ actual: D('6100'), period: { from: '2026-01-01', to: today }, openedOn: '2026-10-10', first: '2026-10-03', historyTotal: D('6100'), today });
    expect([openedLater.value!.toFixed(2), openedLater.fill]).toEqual(['6100.00', null]);
    const month = fillBeforeFirst({ actual: D('200'), period: { from: '2026-12-01', to: today }, openedOn: null, first: '2026-10-03', historyTotal: D('6100'), today });
    expect([month.value!.toFixed(2), month.fill]).toEqual(['200.00', null]);
  });

  it('under four weeks of history: no estimate, flagged instead of guessing from a few days', () => {
    const f = fillBeforeFirst({ actual: D('900'), period: { from: '2026-01-01', to: today }, openedOn: null, first: '2026-11-20', historyTotal: D('900'), today });
    expect([f.value!.toFixed(2), f.fill, f.tooShort]).toEqual(['900.00', null, true]);
    const none = fillBeforeFirst({ actual: null, period: { from: '2026-01-01', to: today }, openedOn: null, first: null, historyTotal: null, today });
    expect([none.value, none.fill, none.tooShort]).toEqual([null, null, false]);
  });

  it('all time from the opening date fills sales and food cost separately; left and % use the filled numbers', () => {
    const period = { from: '2026-07-05', to: today }; // opened Jul 5
    const r = toDateResult({
      categoryRows: [{ group_kind: 'category', group_key: 'meat', amount: '6100' }, { group_kind: 'total', group_key: 'total', amount: '6100', invoice_count: 20 }],
      salesRows: [{ food_sales: '18300', line_count: 400 }], stockOutFood: D('0'),
    });
    // Invoices from Oct 3 ($100/day; Jul 5 – Oct 2 = 90 days), sales from Sep 3 ($200/day over 91 days; Jul 5 – Sep 2 = 60 days).
    const e = withEstimates(r, period, { openedOn: '2026-07-05', today, firstInvoice: '2026-10-03', costHistory: D('6100'), firstSale: '2026-09-03', salesHistory: D('18200') });
    expect([e.foodCost!.toFixed(2), e.costFill!.days, e.sales!.toFixed(2), e.salesFill!.days, e.left!.toFixed(2), e.pct!.toFixed(1)])
      .toEqual(['15100.00', 90, '30300.00', 60, '15200.00', '49.8']);
  });
});

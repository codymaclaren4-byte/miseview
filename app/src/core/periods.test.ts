import { describe, expect, it } from 'vitest';
import { Decimal } from './decimal';
import { toDatePeriods, toDateResult } from './periods';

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

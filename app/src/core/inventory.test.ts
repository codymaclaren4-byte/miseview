import { describe, expect, it } from 'vitest';
import { Decimal } from './decimal';
import { countsForWeek, inventoryFoodCost, type Count } from './inventory';

const c = (locationId: string, date: string, v: string): Count => ({ locationId, date, value: new Decimal(v) });

describe('countsForWeek', () => {
  const counts = [c('a', '2026-11-08', '4000'), c('a', '2026-11-15', '3500'), c('b', '2026-11-09', '1000')];
  it('uses the night before or the first morning to open, the last night or next morning to close', () => {
    const r = countsForWeek(counts, '2026-11-09', ['a']); // Mon 9 – Sun 15
    expect(r.opening[0].value.toString()).toBe('4000');
    expect(r.closing[0].value.toString()).toBe('3500');
    expect(r.missing).toEqual([]);
  });
  it('reports which location is missing which count', () => {
    const r = countsForWeek(counts, '2026-11-09', ['a', 'b']);
    expect(r.missing).toEqual([{ locationId: 'b', which: 'closing' }]);
  });
});

describe('inventoryFoodCost', () => {
  it('opening + purchases − closing, over food sales', () => {
    const r = inventoryFoodCost({ opening: [c('a', 'x', '4000')], closing: [c('a', 'y', '3500')], missing: [], purchases: new Decimal('2500'), foodSales: new Decimal('10000') });
    expect(r.ok && r.used.toString()).toBe('3000');
    expect(r.ok && r.pct!.toString()).toBe('30');
    expect(r.ok && r.flags).toEqual([]);
  });
  it('never calculates with a missing count', () => {
    expect(inventoryFoodCost({ opening: [c('a', 'x', '1')], closing: [], missing: [{}], purchases: new Decimal(1), foodSales: new Decimal(1) }).ok).toBe(false);
  });
  it('flags a week that used less than nothing, and stock that more than doubled', () => {
    const r = inventoryFoodCost({ opening: [c('a', 'x', '1000')], closing: [c('a', 'y', '5000')], missing: [], purchases: new Decimal('500'), foodSales: new Decimal('10000') });
    expect(r.ok && r.flags).toEqual(['negative_use', 'big_swing']);
  });
});

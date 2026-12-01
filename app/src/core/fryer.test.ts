import { describe, expect, it } from 'vitest';
import { Decimal } from './decimal';
import { computeFryerOil, type FryerIn } from './fryer';

const d = (s: string | number) => new Decimal(String(s));
const LB = d('453.59237'), OZ = d('28.349523125');
const lb = (n: string | number) => d(n).times(LB);
const oz = (n: string | number) => d(n).times(OZ);

// Hand-checked example (oil priced at $1.00 per lb so costs read as pounds of oil):
// Fryer A (chicken) and B (fries), 35 lb each, changed every 4 days -> 14 changes in 56 days -> 490 lb dumped each.
// Bought 1,200 lb -> top-off 1,200 - 980 = 220 lb, split by weight fried:
//   chicken 800 orders x 5 oz = 250 lb; fries 1,600 x 6 oz = 600 lb; total 850 lb.
//   A: 490 + 220 x 250/850 = 554.70588 lb oil / 250 lb fried -> x 5/16 lb per order = $0.693382
//   B: 490 + 220 x 600/850 = 645.29412 lb oil / 600 lb fried -> x 6/16 lb per order = $0.403309
const fryers = (): FryerIn[] => [
  { id: 'A', name: 'Fryer A', capacityG: lb(35), changes: d(56).dividedBy(4), mode: 'schedule', items: [{ menuItemId: 'chicken', friedG: oz(5) }] },
  { id: 'B', name: 'Fryer B', capacityG: lb(35), changes: d(56).dividedBy(4), mode: 'schedule', items: [{ menuItemId: 'fries', friedG: oz(6) }] },
];
const sold = new Map([['chicken', d(800)], ['fries', d(1600)]]);
const base = { soldQty: sold, boughtG: lb(1200), pricePerG: d(1).dividedBy(LB), windowDays: 56 };

describe('fryer oil per order', () => {
  it('splits dumps per fryer and top-off by weight fried (hand-checked)', () => {
    const r = computeFryerOil({ ...base, fryers: fryers() });
    expect(r.flags).toEqual([]);
    expect(r.dumpedG.dividedBy(LB).toFixed(6)).toBe('980.000000');
    expect(r.topOffG.dividedBy(LB).toFixed(6)).toBe('220.000000');
    expect(r.perOrder.get('chicken')!.toFixed(6)).toBe('0.693382');
    expect(r.perOrder.get('fries')!.toFixed(6)).toBe('0.403309');
    // Every pound of oil bought is assigned to sold food exactly once.
    const assigned = r.perOrder.get('chicken')!.times(800).plus(r.perOrder.get('fries')!.times(1600));
    expect(assigned.toFixed(6)).toBe('1200.000000');
  });

  it('an item fried in two fryers carries both shares', () => {
    const f = fryers();
    f[1].items.push({ menuItemId: 'chicken', friedG: oz(1) }); // e.g. a side of fries on the sandwich plate
    const r = computeFryerOil({ ...base, fryers: f });
    expect(r.perOrder.get('chicken')!.greaterThan(computeFryerOil({ ...base, fryers: fryers() }).perOrder.get('chicken')!)).toBe(true);
  });

  it('logged changes: none logged is flagged', () => {
    const f = fryers().map((x) => ({ ...x, mode: 'log' as const, changes: d(0) }));
    const r = computeFryerOil({ ...base, fryers: f });
    expect(r.flags.filter((x) => x.kind === 'no_changes_logged')).toHaveLength(2);
  });

  it('flags buying more than double what oil changes explain', () => {
    const r = computeFryerOil({ ...base, boughtG: lb(2500), fryers: fryers() });
    const flag = r.flags.find((x) => x.kind === 'bought_much_more');
    expect(flag && 'pctMore' in flag && flag.pctMore.toFixed(0)).toBe('155'); // (2500-980)/980
  });

  it('flags buying less than was dumped, and adds no top-off', () => {
    const r = computeFryerOil({ ...base, boughtG: lb(700), fryers: fryers() });
    expect(r.flags[0].kind).toBe('bought_less');
    expect(r.topOffG.isZero()).toBe(true);
    expect(r.perOrder.get('fries')!.toFixed(6)).toBe('0.306250'); // 490/600 x 6/16
  });

  it('no oil bought: changes still counted, flagged', () => {
    const r = computeFryerOil({ ...base, boughtG: d(0), fryers: fryers() });
    expect(r.flags.map((x) => x.kind)).toEqual(['no_purchases']);
    expect(r.perOrder.get('chicken')!.toFixed(6)).toBe('0.612500'); // 490/250 x 5/16
  });

  it('no sales, no price, or too little history: no number at all (never a guess)', () => {
    expect(computeFryerOil({ ...base, soldQty: new Map(), fryers: fryers() }).perOrder.size).toBe(0);
    expect(computeFryerOil({ ...base, pricePerG: null, fryers: fryers() }).flags[0].kind).toBe('no_price');
    const short = computeFryerOil({ ...base, windowDays: 10, fryers: fryers() });
    expect([short.perOrder.size, short.flags[0].kind]).toEqual([0, 'short_history']);
  });

  it('a fryer with no size is flagged and adds no dumps', () => {
    const f = fryers(); f[0].capacityG = null;
    const r = computeFryerOil({ ...base, fryers: f });
    expect(r.flags.some((x) => x.kind === 'no_capacity')).toBe(true);
    expect(r.dumpedG.dividedBy(LB).toFixed(0)).toBe('490');
  });
});

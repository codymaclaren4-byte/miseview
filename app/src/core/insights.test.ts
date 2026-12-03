import { describe, expect, it } from 'vitest';
import { Decimal } from './decimal';
import { cheaperSupplier, invoicePriceImpact } from './insights';

const d = (s: string | number) => new Decimal(String(s));

describe('invoice price impact', () => {
  it('prices each change on 4 weeks of usage, as dollars a month (x 52/48)', () => {
    // Beef: 48,000 g used in 4 weeks; $0.0090/g -> $0.0100/g = +$48 per 4 weeks = +$52 a month.
    // Lettuce: down $0.001/g on 12,000 g = -$12 per 4 weeks = -$13 a month. Truffle oil: changed but not in dishes sold.
    const r = invoicePriceImpact(
      [
        { ingredientId: 'beef', name: 'Beef', cost: d('0.0100') },
        { ingredientId: 'beef', name: 'Beef', cost: d('0.0200') }, // second line, same item: the first one passed wins
        { ingredientId: 'lettuce', name: 'Lettuce', cost: d('0.004') },
        { ingredientId: 'truffle', name: 'Truffle oil', cost: d('0.2') },
        { ingredientId: 'salt', name: 'Salt', cost: d('0.001') }, // same price as before: nothing to say
        { ingredientId: 'new', name: 'New item', cost: d('0.5') }, // never bought before: nothing to compare
      ],
      new Map([['beef', { cost: d('0.0090'), date: '2026-11-16' }], ['lettuce', { cost: d('0.005'), date: '2026-11-18' }], ['truffle', { cost: d('0.1'), date: null }], ['salt', { cost: d('0.001'), date: null }]]),
      new Map([['beef', d(48000)], ['lettuce', d(12000)], ['salt', d(500)]]),
    );
    expect(r.items.map((i) => [i.name, i.changePct.toFixed(1), i.monthly.toFixed(2)])).toEqual([['Beef', '11.1', '52.00'], ['Lettuce', '-20.0', '-13.00']]);
    expect(r.total.toFixed(2)).toBe('39.00');
    expect(r.unused).toEqual(['Truffle oil']);
  });
});

describe('cheaper supplier', () => {
  const p = (supplier: string, cost: string, date: string) => ({ supplier, cost: d(cost), date });
  it('finds a cheaper recent supplier for the same item, at least 5% below the latest price', () => {
    const r = cheaperSupplier([p('Harbor', '0.0110', '2026-11-20'), p('Prime', '0.0100', '2026-11-02'), p('Corner', '0.0108', '2026-10-15')]);
    expect(r?.current.supplier).toBe('Harbor');
    expect(r?.cheaper.supplier).toBe('Prime');
    expect(r?.savingPct.toFixed(2)).toBe('9.09');
  });
  it('says nothing for a single supplier, a small gap, or when the latest is already cheapest', () => {
    expect(cheaperSupplier([p('Harbor', '0.01', '2026-11-20')])).toBeNull();
    expect(cheaperSupplier([p('Harbor', '0.0100', '2026-11-20'), p('Prime', '0.0097', '2026-11-02')])).toBeNull(); // 3%
    expect(cheaperSupplier([p('Harbor', '0.0090', '2026-11-20'), p('Prime', '0.0100', '2026-11-02')])).toBeNull();
  });
});

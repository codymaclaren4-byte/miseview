import { describe, expect, it } from 'vitest';
import { Decimal } from './decimal';
import { basePerPack, describeBase, packLabel, splitStockOut } from './stockout';

describe('stock going out', () => {
  it('splits values like purchases: food, bar, not food; unpriced entries are counted, never guessed', () => {
    const s = splitStockOut([
      { category: 'poultry', notFood: false, value: '90.72' },
      { category: 'poultry', notFood: false, value: '108.86' },
      { category: 'alcohol', notFood: false, value: '40.00' },
      { category: 'packaging', notFood: false, value: '12.00' },
      { category: 'dry_goods', notFood: true, value: '5.00' }, // marked not food on the ingredient
      { category: 'meat', notFood: false, value: null },
    ]);
    expect([s.food.toFixed(2), s.alcohol.toFixed(2), s.nonFood.toFixed(2), s.unpriced, s.count]).toEqual(['199.58', '40.00', '17.00', 1, 6]);
  });

  it('a pack holds unit price ÷ price per base unit (e.g. a $106 case of 4 x 10 lb chicken)', () => {
    const perGram = new Decimal(106).dividedBy(new Decimal('18143.6948')); // 40 lb in grams
    expect(basePerPack('106.00', perGram.toString())!.toDecimalPlaces(4).toFixed()).toBe('18143.6948');
    expect(basePerPack('106.00', null)).toBeNull();
    expect(basePerPack('0', '0.01')).toBeNull();
  });

  it('describes the pack as printed, or 1 of the billed unit for catch-weight lines', () => {
    expect(packLabel({ pack_text: '4/10 LB', quantity_unit: 'CS' })).toBe('4/10 LB');
    expect(packLabel({ pack_text: '4/10 LB', quantity_unit: 'LB' })).toBe('1 lb');
    expect(packLabel({ pack_text: null, quantity_unit: null })).toBe('pack');
  });

  it('shows amounts in units people use', () => {
    expect(describeBase(new Decimal('18143.69480'), 'mass')).toBe('40 lb');
    expect(describeBase(new Decimal('15141.647136'), 'volume')).toBe('4 gal');
    expect(describeBase(new Decimal('473.176473'), 'volume')).toBe('16 fl oz');
    expect(describeBase(new Decimal(48), 'count')).toBe('48 each');
  });
});

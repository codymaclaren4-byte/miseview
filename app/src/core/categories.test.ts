import { describe, expect, it } from 'vitest';
import { CATEGORY_IDS, checkCategory, countsInFoodCost, isNonFood, splitPurchases } from './categories';

describe('categories', () => {
  it('food and non-alcoholic beverages count toward food cost; nothing else does', () => {
    for (const c of ['produce', 'meat', 'poultry', 'seafood', 'dairy', 'bakery', 'dry_goods', 'frozen', 'beverage']) expect(countsInFoodCost(c)).toBe(true);
    for (const c of ['alcohol', 'packaging', 'supplies', 'equipment', 'other', 'made_up']) expect(countsInFoodCost(c)).toBe(false);
  });
  it('pots and pans (equipment), cleaning, packaging and other are non-food; alcohol is not "non-food"', () => {
    expect(['packaging', 'supplies', 'equipment', 'other'].every(isNonFood)).toBe(true);
    expect(isNonFood('alcohol')).toBe(false);
    expect(isNonFood('dry_goods')).toBe(false);
  });
  it('category list matches the database check constraint (migration …0009)', () => {
    expect([...CATEGORY_IDS].sort()).toEqual(['alcohol', 'bakery', 'beverage', 'dairy', 'dry_goods', 'equipment', 'frozen', 'meat', 'other', 'packaging', 'poultry', 'produce', 'seafood', 'supplies'].sort());
  });
});

describe('checkCategory (second opinion on the AI)', () => {
  it('flags food in a non-food category (the founder’s Thom’s Bread lines saved as "other")', () => {
    for (const d of ['BRIOCHE BUNS CASE OF 60', 'CLUB CASE 60PCS', 'CLR FRY OIL 35#', 'CHKN BRST BNLS 10#', 'KS EVOO 2L', 'EGGS LARGE 15DZ', 'MOZZ SHRED 4/5#'])
      for (const c of ['other', 'supplies', 'equipment', 'packaging']) expect(checkCategory(d, c, 'product'), `${d} / ${c}`).toBe('looks_like_food');
  });
  it('leaves real non-food alone, even with a food word in it', () => {
    for (const [d, c] of [['12QT SS STOCK POT', 'equipment'], ['HALF SHEET PAN 2PK', 'equipment'], ['BUN PAN 18X26', 'equipment'], ['FRYER OIL FILTER 100CT', 'supplies'],
      ['QUAT SANITIZER 1GAL', 'supplies'], ['NITRILE GLOVES L', 'supplies'], ['DELI CONTAINER 32OZ', 'packaging'], ['SOUP CUP 12OZ W/LID', 'packaging'], ['MENU PRINTING', 'other']])
      expect(checkCategory(d, c, 'product'), d).toBeNull();
  });
  it('never second-guesses food categories, alcohol, fees or tax', () => {
    expect(checkCategory('BRIOCHE BUNS', 'bakery', 'product')).toBeNull();
    expect(checkCategory('BUTTER CHARDONNAY 750ML', 'alcohol', 'product')).toBeNull();
    expect(checkCategory('FUEL SURCHARGE', 'other', 'fee')).toBeNull();
    expect(checkCategory('SALES TAX', 'other', 'tax')).toBeNull();
  });
});

describe('splitPurchases', () => {
  it('a restaurant-supply receipt: only food counts; the rest is split out exactly', () => {
    // Hand-checked receipt: fry oil 2 @ 38.99 = 77.98, chicken 45.50, 12qt stock pot 64.99,
    // sanitizer 18.25, wine 24.00, instant savings on oil -5.00, bag fee 0.10, tax 8.43 (footer only).
    const lines = [
      { kind: 'product', category: 'dry_goods', lineTotal: '77.98' },
      { kind: 'product', category: 'poultry', lineTotal: '45.50' },
      { kind: 'product', category: 'equipment', lineTotal: '64.99' },
      { kind: 'product', category: 'supplies', lineTotal: '18.25' },
      { kind: 'product', category: 'alcohol', lineTotal: '24.00' },
      { kind: 'credit', category: 'dry_goods', lineTotal: '-5.00' },
      { kind: 'fee', category: 'other', lineTotal: '0.10' },
    ];
    // Lines sum to 225.82; printed total 234.25 includes 8.43 tax printed only in the footer.
    const s = splitPurchases([{ total: '234.25', lines }]);
    expect(s.food.toFixed(2)).toBe('118.48');      // 77.98 + 45.50 - 5.00
    expect(s.nonFood.toFixed(2)).toBe('83.24');    // 64.99 + 18.25
    expect(s.alcohol.toFixed(2)).toBe('24.00');
    expect(s.taxAndFees.toFixed(2)).toBe('0.10');
    expect(s.unitemized.toFixed(2)).toBe('8.43');
    expect(s.billed.toFixed(2)).toBe('234.25');
    // Every dollar is accounted for exactly once
    expect(s.food.plus(s.nonFood).plus(s.alcohol).plus(s.taxAndFees).plus(s.unitemized).toFixed(2)).toBe('234.25');
  });
  it('no printed total: billed is the sum of lines and nothing is unitemized', () => {
    const s = splitPurchases([{ total: null, lines: [{ kind: 'product', category: 'produce', lineTotal: '10.00' }, { kind: 'tax', category: 'other', lineTotal: '0.70' }] }]);
    expect(s.billed.toFixed(2)).toBe('10.70');
    expect(s.unitemized.toFixed(2)).toBe('0.00');
    expect(s.food.toFixed(2)).toBe('10.00');
    expect(s.taxAndFees.toFixed(2)).toBe('0.70');
  });
  it('numbers from the database (JSON numbers) and missing line totals', () => {
    const s = splitPurchases([{ total: 12.5, lines: [{ kind: 'product', category: 'meat', lineTotal: 12.5 }, { kind: 'product', category: 'meat', lineTotal: null }] }]);
    expect(s.food.toFixed(2)).toBe('12.50');
    expect(s.unitemized.toFixed(2)).toBe('0.00');
  });
});

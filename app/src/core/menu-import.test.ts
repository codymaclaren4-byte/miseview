import { describe, expect, it } from 'vitest';
import { compareMenu, detectMenuMapping, menuFromRows, squareCatalogToMenu } from './menu-import';
import { parseCsv } from './csv';

const usd = (c: number) => ({ amount: c, currency: 'USD' });

describe('menu import', () => {
  it('never auto-prices an item two POS prices point at, or a name two Square items share', () => {
    const rows = compareMenu(
      [{ key: 'coke small', name: 'Coke (Small)', price: '2.00', category: null, alcohol: false, priceVaries: false },
       { key: 'coke large', name: 'Coke (Large)', price: '3.00', category: null, alcohol: false, priceVaries: false }],
      [{ id: 'c', name_key: 'coke', price: '2.50' }],
      [{ alias_key: 'coke small', menu_item_id: 'c' }, { alias_key: 'coke large', menu_item_id: 'c' }],
    );
    expect(rows.map((r) => r.status)).toEqual(['same', 'same']);
    const dup = squareCatalogToMenu([
      { type: 'ITEM', id: 'P', item_data: { name: 'Margarita', variations: [{ item_variation_data: { name: 'Regular', price_money: { amount: 1400, currency: 'USD' } } }] } },
      { type: 'ITEM', id: 'D', item_data: { name: 'Margarita', variations: [{ item_variation_data: { name: 'Regular', price_money: { amount: 1100, currency: 'USD' } } }] } },
    ]);
    expect(dup).toHaveLength(1);
    expect(dup[0].priceVaries).toBe(true);
  });

  it('reads Square catalog items with variations, categories, nested or listed separately', () => {
    const items = squareCatalogToMenu([
      { type: 'CATEGORY', id: 'C1', category_data: { name: 'Burgers' } },
      { type: 'ITEM', id: 'I1', item_data: { name: 'Burger', categories: [{ id: 'C1' }], variations: [
        { type: 'ITEM_VARIATION', item_variation_data: { name: 'Regular', pricing_type: 'FIXED_PRICING', price_money: usd(1200) } },
        { type: 'ITEM_VARIATION', item_variation_data: { name: 'Double', pricing_type: 'FIXED_PRICING', price_money: usd(1600), location_overrides: [{ price_money: usd(1700) }] } },
      ] } },
      { type: 'ITEM', id: 'I2', item_data: { name: 'IPA', is_alcoholic: true } },
      { type: 'ITEM_VARIATION', id: 'V2', item_variation_data: { item_id: 'I2', name: 'Pint', price_money: usd(750) } },
      { type: 'ITEM', id: 'I3', item_data: { name: 'Market fish', variations: [{ item_variation_data: { name: 'Regular', pricing_type: 'VARIABLE_PRICING' } }] } },
      { type: 'ITEM', id: 'I4', is_deleted: true, item_data: { name: 'Gone', variations: [{ item_variation_data: { price_money: usd(100) } }] } },
      { type: 'ITEM', id: 'I5', item_data: { name: 'Old', is_archived: true, variations: [{ item_variation_data: { price_money: usd(100) } }] } },
    ]);
    expect(items.map((i) => [i.name, i.price, i.category, i.alcohol, i.priceVaries])).toEqual([
      ['Burger', '12.00', 'Burgers', false, false],
      ['Burger (Double)', '16.00', 'Burgers', false, true],
      ['IPA (Pint)', '7.50', null, true, false],
      ['Market fish', null, null, false, false],
    ]);
  });

  it('reads a menu export from any POS, detecting the columns', () => {
    const csv = 'Menu export\nItem Name,Variation Name,Category,Price\nBurger,Regular,Mains,$12.00\nBurger,Double,Mains,16\nFries,,Sides,4.5\nTotal,,,\n';
    const rows = parseCsv(csv);
    const m = detectMenuMapping(rows);
    expect(m).toMatchObject({ headerRow: 1, name: 0, variation: 1, category: 2, price: 3 });
    const { items, skipped } = menuFromRows(rows, m);
    expect(items.map((i) => [i.name, i.price, i.category])).toEqual([['Burger', '12.00', 'Mains'], ['Burger (Double)', '16.00', 'Mains'], ['Fries', '4.50', 'Sides']]);
    expect(skipped).toBe(1);
  });

  it('compares with the menu: new, price change, same, remembered POS names, no price', () => {
    const rows = compareMenu(
      [
        { key: 'burger', name: 'Burger', price: '13.00', category: null, alcohol: false, priceVaries: false },
        { key: 'fries', name: 'Fries', price: '4.50', category: null, alcohol: false, priceVaries: false },
        { key: 'cheeseburger dlx', name: 'Cheeseburger DLX', price: '15.00', category: null, alcohol: false, priceVaries: false },
        { key: 'salad', name: 'Salad', price: '9.00', category: null, alcohol: false, priceVaries: false },
        { key: 'market fish', name: 'Market fish', price: null, category: null, alcohol: false, priceVaries: false },
        { key: 'steak', name: 'Steak', price: '30.00', category: null, alcohol: false, priceVaries: true },
      ],
      [{ id: 'm1', name_key: 'burger', price: 12 }, { id: 'm2', name_key: 'fries', price: '4.5' }, { id: 'm3', name_key: 'deluxe cheeseburger', price: '15' }, { id: 'm4', name_key: 'steak', price: 28 }],
      [{ alias_key: 'cheeseburger dlx', menu_item_id: 'm3' }],
    );
    expect(rows.map((r) => [r.key, r.status, r.menuItemId, r.currentPrice])).toEqual([
      ['burger', 'price', 'm1', '12.00'],
      ['fries', 'same', 'm2', '4.50'],
      ['cheeseburger dlx', 'same', 'm3', '15.00'],
      ['salad', 'new', null, null],
      ['market fish', 'no_price', null, null],
      ['steak', 'same', 'm4', '28.00'], // price differs by location: left alone
    ]);
  });
});

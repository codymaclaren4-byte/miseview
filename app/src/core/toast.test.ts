import { describe, expect, it } from 'vitest';
import { aggregateToastOrders, inferToastPriceMode, toastHost, toastMenuToItems, type TOrder } from './toast';

const check = (amount: number, selections: object[]) => ({ amount, selections });
// Synthetic Toast-shaped orders where `price` is the LINE total including add-ons.
const lineOrders: TOrder[] = [
  { businessDate: 20261128, checks: [check(24, [{ displayName: 'Burger', quantity: 2, price: 24 }])] },
  { businessDate: 20261128, checks: [check(15.5, [{ displayName: 'Burger', quantity: 1, price: 13.5, modifiers: [{ displayName: 'Bacon', price: 1.5 }] }, { displayName: 'Soda', quantity: 1, price: 2 }])] },
  { businessDate: 20261128, checks: [check(9, [{ displayName: 'Fries', quantity: 3, price: 9 }])] },
  { businessDate: 20261129, checks: [check(30, [{ displayName: 'Gift Card', quantity: 1, price: 30, selectionType: 'TOAST_CARD_SELL' }])] },
  { businessDate: 20261129, voided: true, checks: [check(99, [{ displayName: 'Burger', quantity: 9, price: 99 }])] },
  { businessDate: 20261129, checks: [check(12, [{ displayName: 'Burger', quantity: 1, price: 12, refundDetails: { refundAmount: 12 } }, { displayName: 'Steak', quantity: 1, price: 30, voided: true }])] },
];

describe('Toast sales', () => {
  it('chooses the reading of price that adds up to each check, and refuses when none does', () => {
    expect(inferToastPriceMode(lineOrders)).toEqual({ status: 'ok', mode: 'line' });
    const unitOrders: TOrder[] = [1, 2, 3].map(() => ({ businessDate: 20261128, checks: [check(24, [{ displayName: 'Burger', quantity: 2, price: 12 }])] }));
    expect(inferToastPriceMode(unitOrders)).toEqual({ status: 'ok', mode: 'unit' });
    const modsOrders: TOrder[] = [1, 2, 3].map(() => ({ businessDate: 20261128, checks: [check(13.5, [{ displayName: 'Burger', quantity: 1, price: 12, modifiers: [{ price: 1.5 }] }])] }));
    expect(inferToastPriceMode(modsOrders)).toEqual({ status: 'ok', mode: 'line+mods' });
    const nonsense: TOrder[] = [1, 2, 3].map(() => ({ businessDate: 20261128, checks: [check(50, [{ displayName: 'Burger', quantity: 2, price: 12 }])] }));
    expect(inferToastPriceMode(nonsense).status).toBe('mismatch');
    // Single items only: every reading gives the same totals, so any reading is safe.
    expect(inferToastPriceMode([{ businessDate: 20261128, checks: [check(12, [{ displayName: 'Burger', quantity: 1, price: 12 }])] }])).toEqual({ status: 'any' });
  });

  it('is decided by the checks that can tell the readings apart, not drowned out by the rest', () => {
    // Price is really PER UNIT. 97 single-item checks fit every reading; 3 multi-quantity checks prove "unit".
    const singles: TOrder[] = Array.from({ length: 97 }, () => ({ businessDate: 20261128, checks: [check(12, [{ displayName: 'Burger', quantity: 1, price: 12 }])] }));
    const multis: TOrder[] = Array.from({ length: 3 }, () => ({ businessDate: 20261128, checks: [check(24, [{ displayName: 'Burger', quantity: 2, price: 12 }])] }));
    expect(inferToastPriceMode([...singles, ...multis])).toEqual({ status: 'ok', mode: 'unit' });
    // Deciding checks that disagree with each other: not verifiable.
    const conflict: TOrder[] = [...singles, ...multis, ...Array.from({ length: 3 }, () => ({ businessDate: 20261128, checks: [check(12, [{ displayName: 'Burger', quantity: 2, price: 12 }])] }))];
    expect(inferToastPriceMode(conflict).status).toBe('mismatch');
  });

  it('sums net sales per business day; voids skipped, refunds subtracted, gift cards flagged', () => {
    const days = aggregateToastOrders(lineOrders, 'line', { from: '2026-11-28', to: '2026-11-29' });
    const d1 = days.get('2026-11-28')!;
    const burger = d1.find((l) => l.key === 'burger')!;
    expect([burger.qty.toString(), burger.net.toFixed(2)]).toEqual(['3', '37.50']);
    const d2 = days.get('2026-11-29')!;
    expect(d2.find((l) => l.key === 'gift card')!.giftCard).toBe(true);
    expect(d2.find((l) => l.key === 'burger')!.net.toFixed(2)).toBe('0.00'); // refunded
    expect(d2.find((l) => l.key === 'steak')).toBeUndefined(); // voided
  });

  it('reads menus: fixed prices only, nested groups, bar items, ambiguous duplicates', () => {
    const items = toastMenuToItems({ menus: [
      { name: 'Dinner', menuGroups: [{ name: 'Mains', menuItems: [{ name: 'Burger', price: 12, pricingStrategy: 'BASE_PRICE' }, { name: 'Market Fish', price: 0, pricingStrategy: 'OPEN_PRICE' }],
        menuGroups: [{ name: 'Kids', menuItems: [{ name: 'Kids Burger', price: 7, pricingStrategy: 'BASE_PRICE' }] }] },
      { name: 'Drinks', menuItems: [{ name: 'IPA', price: 7.5, pricingStrategy: 'BASE_PRICE', salesCategory: { name: 'Beer' } }, { name: 'Oysters', price: 18, pricingStrategy: 'BASE_PRICE', salesCategory: { name: 'Raw Bar' } }] }] },
      { name: 'Lunch', menuGroups: [{ name: 'Mains', menuItems: [{ name: 'Burger', price: 10, pricingStrategy: 'BASE_PRICE' }] }] },
    ] });
    expect(items.map((i) => [i.name, i.price, i.category, i.alcohol, i.priceVaries])).toEqual([
      ['Burger', '12.00', 'Mains', false, true],
      ['Market Fish', null, 'Mains', false, false],
      ['Kids Burger', '7.00', 'Mains', false, false],
      ['IPA', '7.50', 'Drinks', true, false],
      ['Oysters', '18.00', 'Drinks', false, false],
    ]);
  });

  it('only ever calls Toast hosts', () => {
    expect(toastHost('https://ws-api.toasttab.com/')).toBe('https://ws-api.toasttab.com');
    expect(toastHost('ws-api.toasttab.com')).toBe('https://ws-api.toasttab.com');
    for (const bad of ['http://ws-api.toasttab.com', 'https://toasttab.com.evil.io', 'https://evil.io/?x=.toasttab.com', 'https://a.toasttab.com:8443', 'https://u:p@ws-api.toasttab.com', 'nonsense value']) expect(toastHost(bad)).toBeNull();
  });
});

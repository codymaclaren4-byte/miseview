import { describe, expect, it } from 'vitest';
import { aggregateSquareOrders, dayCanonical, daysBetween, localDate, moneyOf, squareItemName, syncRange, utcWindow, type SqOrder } from './pos';

const usd = (cents: number) => ({ amount: cents, currency: 'USD' });
const tz = 'America/New_York';

describe('Square sales sync math', () => {
  it('converts minor units, including zero-decimal currencies', () => {
    expect(moneyOf(usd(1250)).toFixed(2)).toBe('12.50');
    expect(moneyOf({ amount: 1200, currency: 'JPY' }).toFixed(0)).toBe('1200');
    expect(moneyOf(null).toFixed(2)).toBe('0.00');
  });

  it('names items with their variation, leaving off "Regular"', () => {
    expect(squareItemName('Burger', 'Regular')).toBe('Burger');
    expect(squareItemName('Burger', 'Double')).toBe('Burger (Double)');
    expect(squareItemName('', null, 'GIFT_CARD')).toBe('Gift card');
    expect(squareItemName(null, null, 'CUSTOM_AMOUNT')).toBe('Custom amount');
  });

  it('puts late-night orders on the restaurant’s local day', () => {
    expect(localDate('2026-11-29T03:30:00Z', tz)).toBe('2026-11-28'); // 10:30 pm in New York
    expect(localDate('bad', tz)).toBeNull();
    const w = utcWindow('2026-11-28', '2026-11-28');
    expect(w.start < '2026-11-28T00:00:00.000Z' && w.end > '2026-11-29T00:00:00.000Z').toBe(true);
  });

  it('sums net sales (gross minus discounts) per item per day, subtracts returns, skips open orders and outside days', () => {
    const orders: SqOrder[] = [
      { state: 'COMPLETED', closed_at: '2026-11-28T18:00:00Z', line_items: [
        { name: 'Burger', variation_name: 'Regular', quantity: '2', gross_sales_money: usd(2400), total_discount_money: usd(400) },
        { name: 'Gift Card', quantity: '1', item_type: 'GIFT_CARD', gross_sales_money: usd(5000) },
      ] },
      { state: 'COMPLETED', closed_at: '2026-11-29T02:00:00Z', line_items: [ // still Nov 28 in New York
        { name: 'burger', quantity: '1', gross_sales_money: usd(1200) },
      ] },
      { state: 'COMPLETED', closed_at: '2026-11-28T20:00:00Z', returns: [{ return_line_items: [
        { name: 'Burger', quantity: '1', gross_return_money: usd(1200) },
      ] }] },
      { state: 'OPEN', closed_at: '2026-11-28T19:00:00Z', line_items: [{ name: 'Burger', quantity: '9', gross_sales_money: usd(9900) }] },
      { state: 'COMPLETED', closed_at: '2026-11-30T15:00:00Z', line_items: [{ name: 'Burger', quantity: '1', gross_sales_money: usd(1200) }] },
    ];
    const days = aggregateSquareOrders(orders, { timeZone: tz, from: '2026-11-28', to: '2026-11-29' });
    expect([...days.keys()]).toEqual(['2026-11-28']);
    const lines = days.get('2026-11-28')!;
    const burger = lines.find((l) => l.key === 'burger')!;
    expect(burger.qty.toString()).toBe('2'); // 2 + 1 − 1 returned
    expect(burger.net.toFixed(2)).toBe('20.00'); // 24 − 4 + 12 − 12
    expect(lines.find((l) => l.key === 'gift card')!.giftCard).toBe(true);
    expect(dayCanonical(lines)).toBe(dayCanonical(aggregateSquareOrders(orders, { timeZone: tz, from: '2026-11-28', to: '2026-11-29' }).get('2026-11-28')!));
  });

  it('first sync goes back 8 weeks; later syncs re-check the last 3 days', () => {
    expect(syncRange('2026-12-01', null)).toEqual({ from: '2026-10-07', to: '2026-12-01' });
    expect(syncRange('2026-12-01', '2026-11-30')).toEqual({ from: '2026-11-27', to: '2026-12-01' });
    expect(syncRange('2026-12-01', '2026-01-01').from).toBe('2026-10-07');
    expect(daysBetween('2026-11-29', '2026-12-01')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01']);
  });
});

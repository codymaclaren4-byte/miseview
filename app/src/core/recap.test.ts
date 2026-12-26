import { describe, expect, it } from 'vitest';
import { Decimal } from './decimal';
import type { CostContext, IngredientInfo, MenuItem, Recipe, SoldItem } from './costing';
import { buildRecap, recipeUsage, roundUpHalfDollar, salesUsage } from './recap';

// Synthetic kitchen with hand-checked numbers (prices per base unit: $/g, $/ml, $/each).
// Burger = 1 bun ($0.50) + 200 g beef ($0.01/g = $2.00) + 40 g lettuce at 80% usable (50 g bought x $0.005 = $0.25)
//        + 30 ml sauce (sauce is 1,000 ml made from 1,000 ml mayo at $0.004/ml = $0.12)  =>  $2.87 a burger.
const d = (s: string | number) => new Decimal(String(s));
const ing = (id: string, dimension: IngredientInfo['dimension'], extra: Partial<IngredientInfo> = {}): IngredientInfo =>
  ({ id, name: id[0].toUpperCase() + id.slice(1), dimension, densityGPerMl: null, yieldPct: d(100), ...extra });
const line = (id: string, o: Partial<Recipe['lines'][number]>) => ({ id, ingredientId: null, subRecipeId: null, rawText: null, quantity: null, unit: null, ...o });
const recipes: Recipe[] = [
  { id: 'sauce', name: 'Sauce', yieldQty: d(1000), yieldUnit: 'ml', lines: [line('s1', { ingredientId: 'mayo', quantity: d(1000), unit: 'ml' })] },
  { id: 'plate', name: 'Burger', yieldQty: d(1), yieldUnit: 'portion', lines: [
    line('p1', { ingredientId: 'bun', quantity: d(1), unit: 'ea' }),
    line('p2', { ingredientId: 'beef', quantity: d(200), unit: 'g' }),
    line('p3', { ingredientId: 'lettuce', quantity: d(40), unit: 'g' }),
    line('p4', { subRecipeId: 'sauce', quantity: d(30), unit: 'ml' }),
  ] },
  { id: 'beerplate', name: 'Beer', yieldQty: d(1), yieldUnit: 'portion', lines: [line('b1', { ingredientId: 'keg', quantity: d(473), unit: 'ml' })] },
];
const ctx: CostContext = {
  recipes: new Map(recipes.map((r) => [r.id, r])),
  ingredients: new Map([ing('beef', 'mass'), ing('lettuce', 'mass', { yieldPct: d(80) }), ing('mayo', 'volume'), ing('bun', 'count'), ing('keg', 'volume')].map((i) => [i.id, i])),
  prices: new Map([['beef', d('0.01')], ['lettuce', d('0.005')], ['mayo', d('0.004')], ['bun', d('0.5')], ['keg', d('0.01')]]),
};
const menu = new Map<string, MenuItem>([
  ['burger', { id: 'burger', name: 'Burger', price: d(8), recipeId: 'plate', servingQty: d(1), servingUnit: 'portion' }],
  ['beer', { id: 'beer', name: 'Beer', price: d(7), recipeId: 'beerplate', servingQty: d(1), servingUnit: 'portion' }],
]);
const sold = (id: string, qty: number, category: SoldItem['category'] = 'food'): SoldItem => ({ menuItemId: id, itemName: id, quantity: d(qty), netSales: d(qty * 8), category });
const week = { foodSales: d(800), purchases: d(300), theoretical: d(287), actualPct: d('37.5'), theoreticalPct: d('35.875'), incomplete: [], unmatchedCount: 0, salesRows: 7 };

const recap = (over: Partial<Parameters<typeof buildRecap>[0]> = {}) => buildRecap({
  weekStart: '2026-11-23', week, target: d(30), ctx, menu,
  weekSales: [sold('burger', 100), sold('beer', 500, 'alcohol')],
  windowSales: [sold('burger', 400)],
  ongoingWeekly: [],
  windowPurchases: new Map([['lettuce', d(300)]]),
  pricesThen: new Map([['beef', d('0.008')], ['lettuce', d('0.005')], ['mayo', d('0.004')], ['bun', d('0.6')]]),
  computedAt: '2026-11-30T12:00:00Z',
  ...over,
});

describe('weekly recap', () => {
  it('says food cost is unknown (never 0%) when no invoices were approved for the week', () => {
    const r = recap({ week: { ...week, purchases: d(0), actualPct: null } });
    expect(r.headline).toContain("isn't known yet");
    expect(r.headline).not.toContain('0.0%');
    expect(r.headline).not.toContain('less food');   // no bought-vs-used claim without purchases
  });

  it('works out ingredient usage through sub-recipes and trim yield', () => {
    const u = recipeUsage('plate', d(1), ctx, new Map());
    expect(u.get('beef')!.toFixed()).toBe('200');
    expect(u.get('lettuce')!.toFixed()).toBe('50'); // 40 g usable / 80%
    expect(u.get('mayo')!.toFixed()).toBe('30');
    expect(u.get('bun')!.toFixed()).toBe('1');
  });

  it('ignores bar sales when adding up food usage', () => {
    const u = salesUsage([sold('burger', 2), sold('beer', 10, 'alcohol')], menu, ctx);
    expect(u.has('keg')).toBe(false);
    expect(u.get('beef')!.toFixed()).toBe('400');
  });

  it('ranks leaks by dollars a week: bought-vs-used, menu price, then price rise', () => {
    const r = recap();
    expect(r.hasSales).toBe(true);
    expect(r.items.map((i) => [i.kind, i.weekly])).toEqual([['usage', '50.00'], ['menu', '50.00'], ['price', '40.00']]);
    // Burger: $2.87 cost on $8 = 35.9%. Price for 30% would be $9.57, capped at +10% ($8.80); rounding up to $9.00
    // would pass the cap, so $8.50.
    const menuItem = r.items.find((i) => i.kind === 'menu')!;
    expect(menuItem.title).toBe('Raise Burger from $8.00 to $8.50');
    expect(menuItem.detail).toContain('35.9% food cost');
    expect(menuItem.detail).toContain('it would be 33.8%');
    expect(menuItem.detail).toContain('about $217 more a month'); // $0.50 x 100 a week x 52 / 12
    // Lettuce: bought $300 in 4 weeks; 400 burgers used 20,000 g x $0.005 = $100 -> $50 a week more.
    expect(r.items[0].title).toBe('You bought about $50 a week more Lettuce than your recipes used');
    expect(r.items[0].detail).toContain('bought $300, the dishes you sold used $100');
    // Beef: +25% since Oct 4 (8 weeks before Nov 29) on 20,000 g used = $40.
    expect(r.items[2].title).toBe('Beef: price up 25.0% since Oct 4');
  });

  it('reports price drops as good news, not leaks', () => {
    const r = recap();
    expect(r.savings).toHaveLength(1);
    expect(r.savings[0].title).toBe('Bun: price down 16.7% since Oct 4');
    expect(r.savings[0].weekly).toBe('10.00');
  });

  it('says how purchases compared with recipes in the headline', () => {
    expect(recap().headline).toBe('Food cost was 37.5% last week (target 30.0%) on $800 of food sales. You bought $13 more food than the dishes you sold should have used (recipes say 35.9%).');
  });

  it('skips small changes and says nothing stood out', () => {
    const r = recap({ pricesThen: new Map(ctx.prices), windowPurchases: new Map([['lettuce', d(104)]]), target: d(40) });
    expect(r.items).toEqual([]);
    expect(r.notes.at(-1)).toMatch(/Nothing stood out/);
  });

  it('never suggests a price change for a dish whose cost is incomplete', () => {
    const noBunPrice = { ...ctx, prices: new Map([...ctx.prices].filter(([k]) => k !== 'bun')) };
    expect(recap({ ctx: noBunPrice }).items.some((i) => i.kind === 'menu')).toBe(false);
  });

  it('has no recap without sales, and flags dishes that are not fully costed', () => {
    const none = recap({ week: { ...week, salesRows: 0, foodSales: d(0) } });
    expect(none.hasSales).toBe(false);
    expect(none.items).toEqual([]);
    expect(none.headline).toMatch(/No sales were imported/);
    expect(recap({ week: { ...week, incomplete: ['Soup'] } }).notes[0]).toMatch(/1 dish you sold isn’t fully costed yet \(Soup\)/);
  });

  it('never suggests more than +10%, even after rounding to 50 cents', () => {
    // $12 dish, $5 cost (41.7%): price for 30% is $16.67, capped at $13.20; rounding up would give $13.50 (+12.5%), so $13.00.
    const m = new Map(menu); m.set('burger', { ...menu.get('burger')!, price: d(12) });
    const pricey = { ...ctx, prices: new Map([...ctx.prices, ['beef', d('0.02215')]]) }; // burger cost 0.5 + 4.43 + 0.25 + 0.12 = 5.30
    const r = recap({ menu: m, ctx: pricey, pricesThen: new Map(pricey.prices) });
    expect(r.items.find((i) => i.kind === 'menu')!.title).toBe('Raise Burger from $12.00 to $13.00');
  });

  it('skips the bought-vs-used check for fryer oil (used per fryer change, not per recipe)', () => {
    expect(recap({ skipUsage: new Set(['lettuce']) }).items.some((i) => i.kind === 'usage')).toBe(false);
  });

  it('flags the same item cheaper from another supplier bought from lately, priced on last week’s usage', () => {
    // Beef: last paid $0.01/g at Harbor; Prime charged $0.008/g (20% less). 20,000 g used last week = $40 a week, $173 a month.
    // No other leaks in this example (prices unchanged, nothing overbought, target above the burger), so it's listed.
    const r = recap({ pricesThen: new Map(ctx.prices), windowPurchases: new Map(), target: d(40), supplierPrices: new Map([['beef', [{ supplier: 'Harbor', cost: d('0.01'), date: '2026-11-25' }, { supplier: 'Prime', cost: d('0.008'), date: '2026-11-04' }]]]) });
    const s = r.items.find((i) => i.kind === 'supplier')!;
    expect(s.title).toBe('Beef: 20.0% cheaper from Prime');
    expect(s.weekly).toBe('40.00');
    expect(s.detail).toContain('about $173 a month, if it’s the same quality');
  });

  it('rounds suggested prices up to the next 50 cents', () => {
    expect(roundUpHalfDollar(d('8.8')).toFixed(2)).toBe('9.00');
    expect(roundUpHalfDollar(d('9.5')).toFixed(2)).toBe('9.50');
    expect(roundUpHalfDollar(d('9.51')).toFixed(2)).toBe('10.00');
  });
});

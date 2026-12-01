import { describe, expect, it } from 'vitest';
import { Decimal } from './decimal';
import {
  addDays, computeWeek, costMenuItem, costPerBase, costRecipe, toIngredientBase, weekStart, wouldCreateCycle,
  type CostContext, type IngredientInfo, type MenuItem, type Recipe,
} from './costing';

const d = (s: string | number) => new Decimal(String(s));
const ing = (id: string, dimension: IngredientInfo['dimension'], extra: Partial<IngredientInfo> = {}): IngredientInfo =>
  ({ id, name: id, dimension, densityGPerMl: null, yieldPct: d(100), ...extra });
const line = (id: string, o: Partial<Recipe['lines'][number]>) => ({ id, ingredientId: null, subRecipeId: null, rawText: null, quantity: null, unit: null, ...o });

// Prices per base unit, derived from purchases (hand-checked):
// canola: $52 per case of 4 x 1 gal -> $13/gal -> per ml = 13 / 3785.411784
// flour:  $31.60 per 50 lb bag -> $0.632/lb -> per g = 0.632 / 453.59237
// onion:  $0.002 per g, 85% usable after trimming
// honey:  $6.00 per lb (mass ingredient, density 1.42 g/ml)
// bun:    $0.95 each
const canola = ing('canola', 'volume');
const flour = ing('flour', 'mass');
const onion = ing('onion', 'mass', { yieldPct: d(85) });
const honey = ing('honey', 'mass', { densityGPerMl: d('1.42') });
const bun = ing('bun', 'count');
const saffron = ing('saffron', 'mass'); // never purchased: no price

function ctx(recipes: Recipe[]): CostContext {
  const per = (r: ReturnType<typeof costPerBase>) => { if (!r.ok) throw new Error('bad'); return r.value; };
  return {
    recipes: new Map(recipes.map((r) => [r.id, r])),
    ingredients: new Map([canola, flour, onion, honey, bun, saffron].map((i) => [i.id, i])),
    prices: new Map([
      ['canola', per(costPerBase(d(13), 'gal', canola))],
      ['flour', per(costPerBase(d('0.632'), 'lb', flour))],
      ['onion', d('0.002')],
      ['honey', per(costPerBase(d(6), 'lb', honey))],
      ['bun', d('0.95')],
    ]),
  };
}

describe('unit conversion to ingredient base', () => {
  it('volume and weight within the same dimension are exact', () => {
    expect(toIngredientBase(d(1), 'gal', canola)).toEqual({ ok: true, value: d('3785.411784') });
    expect(toIngredientBase(d(1), 'lb', flour)).toEqual({ ok: true, value: d('453.59237') });
    expect(toIngredientBase(d(2), 'dozen', bun)).toEqual({ ok: true, value: d(24) });
  });
  it('weight <-> volume only with a density', () => {
    expect(toIngredientBase(d(1), 'cup', flour)).toEqual({ ok: false, issue: 'needs_density' });
    const r = toIngredientBase(d(1), 'cup', honey);
    expect(r.ok && r.value.toFixed(8)).toBe('335.95529583'); // 236.5882365 ml x 1.42 g/ml
  });
  it('count <-> weight needs the weight of one piece (never assumed)', () => {
    expect(toIngredientBase(d(1), 'lb', bun)).toEqual({ ok: false, issue: 'needs_each_weight' });
    expect(toIngredientBase(d(2), 'ea', flour)).toEqual({ ok: false, issue: 'needs_each_weight' });
    expect(toIngredientBase(d(1), 'handful', flour)).toEqual({ ok: false, issue: 'unit_mismatch' });
  });
  it('with the weight of one piece: 2 onions (8 oz each) = 1 lb; a 50 lb bag = 100 onions', () => {
    const onionByWeight = ing('onionW', 'mass', { eachWeightG: d('226.796185') });   // 8 oz
    const onionByCount = ing('onionC', 'count', { eachWeightG: d('226.796185') });
    const two = toIngredientBase(d(2), 'ea', onionByWeight);
    expect(two.ok && two.value.toFixed(5)).toBe('453.59237');                           // grams = 1 lb
    const bag = toIngredientBase(d(50), 'lb', onionByCount);
    expect(bag.ok && bag.value.toFixed(6)).toBe('100.000000');                         // pieces
    // Price: a 50 lb bag at $31.60 = $0.632/lb; 2 onions per lb -> $0.316 per onion when the ingredient is counted
    const per = costPerBase(d('0.632'), 'lb', onionByCount);
    expect(per.ok && per.value.toFixed(4)).toBe('0.3160');
  });
  it('pieces <-> volume needs both density and the weight of one piece', () => {
    const lemon = ing('lemon', 'volume', { eachWeightG: d(100) });
    expect(toIngredientBase(d(1), 'ea', lemon)).toEqual({ ok: false, issue: 'needs_density' });
    const lemonD = ing('lemon', 'volume', { eachWeightG: d(100), densityGPerMl: d('1.0') });
    const r = toIngredientBase(d(3), 'ea', lemonD);
    expect(r.ok && r.value.toFixed(2)).toBe('300.00'); // ml
  });
});

describe('recipe costing', () => {
  it('2 fl oz of oil from a $52 case of 4 x 1 gal costs exactly $0.203125', () => {
    const r: Recipe = { id: 'r', name: 'Fry', yieldQty: d(1), yieldUnit: 'portion', lines: [line('l1', { ingredientId: 'canola', quantity: d(2), unit: 'fl oz' })] };
    const c = costRecipe('r', ctx([r]));
    expect(c.total.toString()).toBe('0.203125');
    expect(c.complete).toBe(true);
  });
  it('applies trim yield: 100 g onion at $0.002/g with 85% yield = $0.2353', () => {
    const r: Recipe = { id: 'r', name: 'Onion', yieldQty: d(1), yieldUnit: 'portion', lines: [line('l1', { ingredientId: 'onion', quantity: d(100), unit: 'g' })] };
    expect(costRecipe('r', ctx([r])).total.toFixed(4)).toBe('0.2353');
  });
  it('mixes units and divides by yield', () => {
    // 250 g flour = 0.348330 ; 2 buns = 1.90 ; total 2.248330 for 4 portions -> 0.562083 each
    const r: Recipe = { id: 'r', name: 'Thing', yieldQty: d(4), yieldUnit: 'portion', lines: [
      line('l1', { ingredientId: 'flour', quantity: d(250), unit: 'g' }),
      line('l2', { ingredientId: 'bun', quantity: d(2), unit: 'ea' }),
    ] };
    const c = costRecipe('r', ctx([r]));
    expect(c.total.toFixed(6)).toBe('2.248330');
    expect(c.perYieldUnit.toFixed(6)).toBe('0.562083');
  });
  it('sub-recipes: a sauce costing $4 for 2 qt used at 4 fl oz adds $0.25', () => {
    // sauce: 4 tbsp honey? make it simple: 2/3 lb honey = $4.00
    const sauce: Recipe = { id: 'sauce', name: 'Honey sauce', yieldQty: d(2), yieldUnit: 'qt', lines: [line('s1', { ingredientId: 'honey', quantity: d('0.6666666666666666666666666667'), unit: 'lb' })] };
    const dish: Recipe = { id: 'dish', name: 'Dish', yieldQty: d(1), yieldUnit: 'portion', lines: [line('d1', { subRecipeId: 'sauce', quantity: d(4), unit: 'fl oz' })] };
    const c = costRecipe('dish', ctx([sauce, dish]));
    expect(c.total.toFixed(4)).toBe('0.2500');
    expect(c.complete).toBe(true);
  });
  it('reports what is missing instead of guessing', () => {
    const r: Recipe = { id: 'r', name: 'Gaps', yieldQty: d(1), yieldUnit: 'portion', lines: [
      line('l1', { ingredientId: 'saffron', quantity: d(1), unit: 'g' }),
      line('l2', { rawText: 'pinch of magic' }),
      line('l3', { ingredientId: 'flour', quantity: null, unit: 'g' }),
      line('l4', { ingredientId: 'flour', quantity: d(1), unit: 'cup' }),
      line('l5', { ingredientId: 'bun', quantity: d(1), unit: 'ea' }),
    ] };
    const c = costRecipe('r', ctx([r]));
    expect(c.complete).toBe(false);
    expect(c.total.toString()).toBe('0.95'); // only the bun is costable
    expect(c.issues.map((i) => i.kind)).toEqual(['no_price', 'unlinked_line', 'missing_quantity', 'needs_density']);
  });
  it('detects recipe loops', () => {
    const a: Recipe = { id: 'a', name: 'A', yieldQty: d(1), yieldUnit: 'portion', lines: [line('x', { subRecipeId: 'b', quantity: d(1), unit: 'portion' })] };
    const b: Recipe = { id: 'b', name: 'B', yieldQty: d(1), yieldUnit: 'portion', lines: [] };
    const recipes = new Map([['a', a], ['b', b]]);
    expect(wouldCreateCycle('b', 'a', recipes)).toBe(true);
    expect(wouldCreateCycle('a', 'a', recipes)).toBe(true);
    expect(wouldCreateCycle('a', 'b', recipes)).toBe(false);
    b.lines.push(line('y', { subRecipeId: 'a', quantity: d(1), unit: 'portion' }));
    expect(costRecipe('a', ctx([a, b])).issues.some((i) => i.kind === 'cycle')).toBe(true);
  });
  it('sub-recipe used in an incompatible unit is flagged', () => {
    const sauce: Recipe = { id: 'sauce', name: 'Sauce', yieldQty: d(2), yieldUnit: 'qt', lines: [] };
    const dish: Recipe = { id: 'dish', name: 'Dish', yieldQty: d(1), yieldUnit: 'portion', lines: [line('d1', { subRecipeId: 'sauce', quantity: d(50), unit: 'g' })] };
    expect(costRecipe('dish', ctx([sauce, dish])).issues[0]).toMatchObject({ kind: 'unit_mismatch' });
  });
});

describe('menu costing', () => {
  const burger: Recipe = { id: 'burger', name: 'Burger', yieldQty: d(1), yieldUnit: 'portion', lines: [
    line('b1', { ingredientId: 'bun', quantity: d(1), unit: 'ea' }),
    line('b2', { ingredientId: 'onion', quantity: d('42.5'), unit: 'g' }), // 42.5 x 0.002 / 0.85 = 0.10
  ] };
  const item: MenuItem = { id: 'm1', name: 'Burger', price: d('12.00'), recipeId: 'burger', servingQty: d(1), servingUnit: 'portion' };
  it('cost, margin and food cost %', () => {
    const m = costMenuItem(item, ctx([burger]));
    expect(m.cost!.toFixed(2)).toBe('1.05');
    expect(m.margin!.toFixed(2)).toBe('10.95');
    expect(m.foodCostPct!.toFixed(2)).toBe('8.75');
  });
  it('no recipe -> no cost (not zero)', () => {
    const m = costMenuItem({ ...item, recipeId: null }, ctx([burger]));
    expect(m.cost).toBeNull();
    expect(m.issues[0].kind).toBe('no_recipe');
  });

  it('weekly P&L: menu cost x quantity sold + ongoing usage; unmatched sales reported', () => {
    const w = computeWeek({
      sales: [
        { menuItemId: 'm1', itemName: 'Burger', quantity: d(100), netSales: d('1200.00') },
        { menuItemId: null, itemName: 'Lemonade', quantity: d(20), netSales: d('80.00') },
      ],
      purchases: d('400.00'),
      menu: new Map([['m1', item]]),
      ongoing: [{ ingredientId: 'canola', quantity: d(2), unit: 'gal' }], // 2 gal/week x $13 = $26
      ctx: ctx([burger]),
    });
    expect(w.netSales.toFixed(2)).toBe('1280.00');
    expect(w.menuCost.toFixed(2)).toBe('105.00');
    expect(w.ongoingCost.toFixed(2)).toBe('26.00');
    expect(w.theoreticalCost.toFixed(2)).toBe('131.00');
    expect(w.actualFoodCostPct!.toFixed(2)).toBe('31.25');     // 400 / 1280
    expect(w.theoreticalFoodCostPct!.toFixed(2)).toBe('10.23'); // 131 / 1280
    expect(w.unmatchedSales).toEqual([{ itemName: 'Lemonade', netSales: d('80.00'), quantity: d(20) }]);
  });
  it('non-food ongoing usage (gloves) is shown but not in theoretical food cost', () => {
    const c = ctx([burger]);
    c.ingredients.set('canola', { ...canola, notFood: true }); // pretend canola is gloves
    const w = computeWeek({
      sales: [{ menuItemId: 'm1', itemName: 'Burger', quantity: d(100), netSales: d('1200.00') }],
      purchases: d('400.00'), menu: new Map([['m1', item]]),
      ongoing: [{ ingredientId: 'canola', quantity: d(2), unit: 'gal' }], ctx: c,
    });
    expect(w.ongoingCost.toFixed(2)).toBe('0.00');
    expect(w.ongoingNonFoodCost.toFixed(2)).toBe('26.00');
    expect(w.theoreticalCost.toFixed(2)).toBe('105.00');
  });
  it('food cost % is over FOOD sales: bar sales and gift cards don’t dilute it (hand-checked)', () => {
    // Food $1,200 (100 burgers), bar $600, gift card $500. Food purchases $400.
    const w = computeWeek({
      sales: [
        { menuItemId: 'm1', itemName: 'Burger', quantity: d(100), netSales: d('1200.00') },
        { menuItemId: null, itemName: 'Draft IPA', quantity: d(100), netSales: d('600.00'), category: 'alcohol' },
        { menuItemId: null, itemName: 'Gift Card', quantity: d(10), netSales: d('500.00'), category: 'not_sales' },
      ],
      purchases: d('400.00'), menu: new Map([['m1', item]]), ongoing: [], ctx: ctx([burger]),
    });
    expect([w.foodSales.toFixed(2), w.alcoholSales.toFixed(2), w.notSales.toFixed(2), w.netSales.toFixed(2)]).toEqual(['1200.00', '600.00', '500.00', '1800.00']);
    expect(w.actualFoodCostPct!.toFixed(2)).toBe('33.33');      // 400 / 1200, not 400 / 2300 (17.39)
    expect(w.theoreticalFoodCostPct!.toFixed(2)).toBe('8.75');  // 105 / 1200
    expect(w.unmatchedSales).toEqual([]);                       // bar items and gift cards aren't "unmatched food"
  });
  it('no sales -> percentages are null, not zero or infinity', () => {
    const w = computeWeek({ sales: [], purchases: d(10), menu: new Map(), ongoing: [], ctx: ctx([]) });
    expect(w.actualFoodCostPct).toBeNull();
  });
});

describe('weeks', () => {
  it('Monday-based weeks', () => {
    expect(weekStart('2026-11-28')).toBe('2026-11-23'); // Saturday -> Monday
    expect(weekStart('2026-11-23')).toBe('2026-11-23');
    expect(weekStart('2026-11-29')).toBe('2026-11-23'); // Sunday belongs to the week starting Monday
    expect(weekStart('2026-11-29', 0)).toBe('2026-11-29'); // Sunday-based
    expect(addDays('2026-11-23', 6)).toBe('2026-11-29');
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
  });
});

describe('attached costs (marinade per 40 lb of chicken)', () => {
  // Hand-checked: chicken $4.00/lb; marinade batch = 1 gal canola at $13/gal = $13.00, one batch per 40 lb of chicken.
  const chickenBase = ing('chicken', 'mass');
  const perG = (r: ReturnType<typeof costPerBase>) => { if (!r.ok) throw new Error('bad'); return r.value; };
  const marinadeRecipe: Recipe = { id: 'marinade', name: 'Chicken marinade', yieldQty: d(1), yieldUnit: 'gal', lines: [line('m1', { ingredientId: 'canola', quantity: d(1), unit: 'gal' })] };
  const plate = (qty: string): Recipe => ({ id: 'plate', name: 'Chicken sandwich', yieldQty: d(1), yieldUnit: 'portion', lines: [line('p1', { ingredientId: 'chicken', quantity: d(qty), unit: 'oz' })] });
  const mk = (chicken: IngredientInfo, recipes: Recipe[]): CostContext => ({
    recipes: new Map(recipes.map((r) => [r.id, r])),
    ingredients: new Map([[chicken.id, chicken], [canola.id, canola]]),
    prices: new Map([['chicken', perG(costPerBase(d(4), 'lb', chickenBase))], ['canola', perG(costPerBase(d(13), 'gal', canola))]]),
  });
  const withMarinade = (extra: Partial<IngredientInfo> = {}) => ({ ...chickenBase, ...extra, addons: [{ recipeId: 'marinade', batches: d(1), coversQty: d(40), coversUnit: 'lb' }] });

  it('5 oz of chicken carries 5/640 of the $13 batch: $1.25 + $0.1015625', () => {
    const rc = costRecipe('plate', mk(withMarinade(), [plate('5'), marinadeRecipe]));
    expect(rc.total.toFixed(7)).toBe('1.3515625');
    expect(rc.lines[0].addons![0].name).toBe('Chicken marinade');
    expect(rc.lines[0].addons![0].cost.toFixed(7)).toBe('0.1015625');
    expect(rc.complete).toBe(true);
  });
  it('with 80% usable chicken, both the chicken and its marinade scale to the raw 6.25 oz', () => {
    const rc = costRecipe('plate', mk(withMarinade({ yieldPct: d(80) }), [plate('5'), marinadeRecipe]));
    expect(rc.lines[0].addons![0].cost.toFixed(9)).toBe('0.126953125'); // 13 x (6.25/16) / 40
    expect(rc.total.toFixed(9)).toBe('1.689453125');                    // 1.5625 + 0.126953125
  });
  it('2 batches per 40 lb doubles the share; same plate in any recipe that uses the chicken', () => {
    const c = withMarinade(); c.addons![0].batches = d(2);
    expect(costRecipe('plate', mk(c, [plate('5'), marinadeRecipe])).lines[0].addons![0].cost.toFixed(7)).toBe('0.2031250');
  });
  it('a unit that cannot convert (per 40 each, chicken by weight) is reported, not guessed', () => {
    const c = withMarinade(); c.addons![0].coversUnit = 'ea';
    const rc = costRecipe('plate', mk(c, [plate('5'), marinadeRecipe]));
    expect(rc.total.toFixed(2)).toBe('1.25');
    expect(rc.complete).toBe(false);
    expect(rc.issues[0].kind).toBe('unit_mismatch');
  });
  it('a marinade that contains the chicken itself is a loop: reported, never infinite', () => {
    const loopy: Recipe = { ...marinadeRecipe, lines: [...marinadeRecipe.lines, line('m2', { ingredientId: 'chicken', quantity: d(1), unit: 'oz' })] };
    const rc = costRecipe('plate', mk(withMarinade(), [plate('5'), loopy]));
    expect(rc.complete).toBe(false);
    expect(rc.issues.some((i) => i.kind === 'cycle')).toBe(true);
  });
  it('without attached costs nothing changes', () => {
    expect(costRecipe('plate', mk(chickenBase, [plate('5'), marinadeRecipe])).total.toFixed(2)).toBe('1.25');
  });
});

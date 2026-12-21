// Recipe, menu and P&L costing. Pure functions over exact decimals. No I/O, no AI.
//
// Conventions
// - Every ingredient has a dimension (mass / volume / count). Its price is stored per BASE unit
//   of that dimension: per gram, per millilitre, or per each.
// - Weight <-> volume conversion happens only when the ingredient has a density (g per ml).
// - Yield % (trim/waste) raises the cost of the usable amount: cost / (yield / 100).
// - Anything that can't be costed is reported as an issue, never filled with a guess.
import { Decimal, type Decimal as D } from './decimal';
import { convert, dimensionOf, normalizeUnit, type Dimension, type UnitCode } from './units';

export const BASE_UNIT: Record<Dimension, UnitCode> = { mass: 'g', volume: 'ml', count: 'ea' };

/** Units offered in recipe dropdowns. "portion" is only for recipe yields and menu servings. */
export const RECIPE_UNITS = ['g', 'kg', 'oz', 'lb', 'ml', 'l', 'tsp', 'tbsp', 'fl oz', 'cup', 'pt', 'qt', 'gal', 'ea', 'dozen'] as const;
export const YIELD_UNITS = ['portion', ...RECIPE_UNITS] as const;
export type RecipeUnit = (typeof RECIPE_UNITS)[number];
export type YieldUnit = (typeof YIELD_UNITS)[number];

export const UNIT_LABELS: Record<YieldUnit, string> = {
  portion: 'portions', g: 'g (grams)', kg: 'kg', oz: 'oz (weight)', lb: 'lb', ml: 'ml', l: 'L (litres)', tsp: 'tsp', tbsp: 'tbsp',
  'fl oz': 'fl oz', cup: 'cup', pt: 'pint', qt: 'quart', gal: 'gallon', ea: 'each', dozen: 'dozen',
};

/**
 * Attached cost (marinade, breading, brine): `batches` of the add-on recipe per `coversQty coversUnit` of this ingredient,
 * e.g. 1 batch of Chicken marinade per 40 lb of chicken breast. Charged on the raw (as-purchased) amount used.
 */
export type IngredientAddon = { recipeId: string; batches: D; coversQty: D; coversUnit: string };
export type IngredientInfo = {
  id: string; name: string; dimension: Dimension; densityGPerMl: D | null; yieldPct: D; notFood?: boolean; addons?: IngredientAddon[];
  /** Average weight of one piece in grams (1 onion ~ 225 g). Lets pieces and weight convert. */
  eachWeightG?: D | null;
};

export type CostIssue =
  | { kind: 'no_price'; ingredient: string }
  | { kind: 'needs_density'; ingredient: string }
  | { kind: 'needs_each_weight'; ingredient: string }
  | { kind: 'unit_mismatch'; item: string; from: string; to: string }
  | { kind: 'missing_quantity'; item: string }
  | { kind: 'unlinked_line'; text: string }
  | { kind: 'cycle'; recipe: string }
  | { kind: 'no_recipe'; item: string }
  | { kind: 'fryer_oil_pending'; item: string };

export type Conversion = { ok: true; value: D } | { ok: false; issue: 'needs_density' | 'needs_each_weight' | 'unit_mismatch' };
type Convertible = Pick<IngredientInfo, 'dimension' | 'densityGPerMl'> & { eachWeightG?: D | null };

/**
 * Converts an amount in `unit` to the ingredient's base unit (g / ml / ea).
 * Weight <-> volume needs the density; pieces <-> weight needs the weight of one piece;
 * pieces <-> volume needs both. Nothing is assumed when they're missing.
 */
export function toIngredientBase(amount: D, unit: string, ing: Convertible): Conversion {
  const u = normalizeUnit(unit);
  if (!u) return { ok: false, issue: 'unit_mismatch' };
  const dim = dimensionOf(u);
  const base = BASE_UNIT[ing.dimension];
  if (dim === ing.dimension) return { ok: true, value: convert(amount, u, base) };
  const density = ing.densityGPerMl && ing.densityGPerMl.greaterThan(0) ? ing.densityGPerMl : null;
  const each = ing.eachWeightG && ing.eachWeightG.greaterThan(0) ? ing.eachWeightG : null;

  // Step 1: the amount in grams (if it can be known).
  let grams: D | null = null;
  if (dim === 'mass') grams = convert(amount, u, 'g');
  else if (dim === 'volume') { if (!density) return { ok: false, issue: 'needs_density' }; grams = convert(amount, u, 'ml').times(density); }
  else { if (!each) return { ok: false, issue: 'needs_each_weight' }; grams = convert(amount, u, 'ea').times(each); }

  // Step 2: grams into the ingredient's base unit.
  if (ing.dimension === 'mass') return { ok: true, value: grams };
  if (ing.dimension === 'volume') { if (!density) return { ok: false, issue: 'needs_density' }; return { ok: true, value: grams.dividedBy(density) }; }
  if (!each) return { ok: false, issue: 'needs_each_weight' };
  return { ok: true, value: grams.dividedBy(each) };
}

/** The issue to show when an amount can't be converted for an ingredient. */
export function conversionIssue(issue: 'needs_density' | 'needs_each_weight' | 'unit_mismatch', ing: Pick<IngredientInfo, 'name' | 'dimension'>, from: string): CostIssue {
  if (issue === 'needs_density') return { kind: 'needs_density', ingredient: ing.name };
  if (issue === 'needs_each_weight') return { kind: 'needs_each_weight', ingredient: ing.name };
  return { kind: 'unit_mismatch', item: ing.name, from, to: BASE_UNIT[ing.dimension] };
}

/**
 * Price per ingredient base unit from a purchase: `costPerPurchaseUnit` is the cost of one
 * `purchaseUnit` (e.g. $13 per gal). Returns e.g. dollars per ml.
 */
export function costPerBase(costPerPurchaseUnit: D, purchaseUnit: string, ing: Convertible): Conversion {
  const amount = toIngredientBase(new Decimal(1), purchaseUnit, ing);
  if (!amount.ok) return amount;
  if (amount.value.isZero()) return { ok: false, issue: 'unit_mismatch' };
  return { ok: true, value: costPerPurchaseUnit.dividedBy(amount.value) };
}

// ---------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------
export type RecipeLine = {
  id: string;
  ingredientId: string | null;
  subRecipeId: string | null;
  rawText: string | null;
  quantity: D | null;
  unit: string | null;
};
export type Recipe = { id: string; name: string; yieldQty: D; yieldUnit: string; lines: RecipeLine[] };

export type LineCost = { lineId: string; cost: D | null; issue?: CostIssue; addons?: { recipeId: string; name: string; cost: D }[] };
export type RecipeCost = {
  recipeId: string;
  total: D;               // sum of costable lines
  perYieldUnit: D;        // total / yield quantity
  yieldUnit: string;
  complete: boolean;      // false if any line couldn't be costed (total is then a minimum)
  lines: LineCost[];
  issues: CostIssue[];
};

export type CostContext = {
  recipes: Map<string, Recipe>;
  ingredients: Map<string, IngredientInfo>;
  prices: Map<string, D>; // ingredient id -> price per base unit (as of the costing date)
};

/** Converts `qty unit` into the recipe's yield unit (same dimension, or both portions). */
function toYieldUnits(qty: D, unit: string, yieldUnit: string): D | null {
  if (unit === 'portion' || yieldUnit === 'portion') return unit === yieldUnit ? qty : null;
  const a = normalizeUnit(unit);
  const b = normalizeUnit(yieldUnit);
  if (!a || !b || dimensionOf(a) !== dimensionOf(b)) return null;
  return convert(qty, a, b);
}

export function costRecipe(recipeId: string, ctx: CostContext, stack: string[] = [], memo = new Map<string, RecipeCost>()): RecipeCost {
  const cached = memo.get(recipeId);
  if (cached) return cached;
  const recipe = ctx.recipes.get(recipeId);
  if (!recipe) throw new Error(`Unknown recipe ${recipeId}`);
  if (stack.includes(recipeId)) {
    const issue: CostIssue = { kind: 'cycle', recipe: recipe.name };
    return { recipeId, total: new Decimal(0), perYieldUnit: new Decimal(0), yieldUnit: recipe.yieldUnit, complete: false, lines: [], issues: [issue] };
  }
  const lines: LineCost[] = [];
  const issues: CostIssue[] = [];
  let total = new Decimal(0);

  for (const l of recipe.lines) {
    const push = (cost: D | null, issue?: CostIssue) => {
      lines.push({ lineId: l.id, cost, issue });
      if (issue) issues.push(issue);
      if (cost) total = total.plus(cost);
    };
    if (!l.ingredientId && !l.subRecipeId) { push(null, { kind: 'unlinked_line', text: l.rawText ?? '' }); continue; }
    if (!l.quantity || !l.unit || !l.quantity.greaterThan(0)) {
      const name = l.ingredientId ? ctx.ingredients.get(l.ingredientId)?.name : ctx.recipes.get(l.subRecipeId!)?.name;
      push(null, { kind: 'missing_quantity', item: name ?? 'item' });
      continue;
    }
    if (l.ingredientId) {
      const ing = ctx.ingredients.get(l.ingredientId);
      if (!ing) { push(null, { kind: 'unlinked_line', text: l.rawText ?? '' }); continue; }
      const price = ctx.prices.get(ing.id);
      const base = toIngredientBase(l.quantity, l.unit, ing);
      if (!base.ok) { push(null, conversionIssue(base.issue, ing, l.unit)); continue; }
      if (!price) { push(null, { kind: 'no_price', ingredient: ing.name }); continue; }
      const usable = ing.yieldPct.dividedBy(100);
      const raw = base.value.dividedBy(usable); // as-purchased amount, in base units
      let cost = raw.times(price);
      // Attached costs: this line's share of each add-on batch (5 oz of chicken = 5/640 of a 40 lb marinade batch).
      const addons: NonNullable<LineCost['addons']> = [];
      const addonIssues: CostIssue[] = [];
      for (const a of ing.addons ?? []) {
        const addonRecipe = ctx.recipes.get(a.recipeId);
        if (!addonRecipe) continue;
        const covered = toIngredientBase(a.coversQty, a.coversUnit, ing);
        if (!covered.ok || covered.value.isZero()) {
          addonIssues.push({ kind: 'unit_mismatch', item: `${addonRecipe.name} on ${ing.name}`, from: a.coversUnit, to: BASE_UNIT[ing.dimension] });
          continue;
        }
        const ac = costRecipe(a.recipeId, ctx, [...stack, recipeId], memo);
        const share = ac.total.times(a.batches).times(raw).dividedBy(covered.value);
        addons.push({ recipeId: a.recipeId, name: addonRecipe.name, cost: share });
        cost = cost.plus(share);
        if (!ac.complete) addonIssues.push(...ac.issues);
      }
      lines.push({ lineId: l.id, cost, issue: addonIssues[0], addons: addons.length ? addons : undefined });
      total = total.plus(cost);
      issues.push(...addonIssues);
    } else {
      const sub = ctx.recipes.get(l.subRecipeId!);
      if (!sub) { push(null, { kind: 'unlinked_line', text: l.rawText ?? '' }); continue; }
      const subCost = costRecipe(sub.id, ctx, [...stack, recipeId], memo);
      const qtyInYield = toYieldUnits(l.quantity, l.unit, sub.yieldUnit);
      if (qtyInYield === null) { push(null, { kind: 'unit_mismatch', item: sub.name, from: l.unit, to: sub.yieldUnit }); continue; }
      const cost = subCost.perYieldUnit.times(qtyInYield);
      lines.push({ lineId: l.id, cost, issue: subCost.complete ? undefined : subCost.issues[0] });
      total = total.plus(cost);
      if (!subCost.complete) issues.push(...subCost.issues);
    }
  }
  const perYieldUnit = recipe.yieldQty.greaterThan(0) ? total.dividedBy(recipe.yieldQty) : new Decimal(0);
  const result: RecipeCost = { recipeId, total, perYieldUnit, yieldUnit: recipe.yieldUnit, complete: issues.length === 0, lines, issues };
  memo.set(recipeId, result);
  return result;
}

/** True if linking `subRecipeId` into `recipeId` would create a loop. */
export function wouldCreateCycle(recipeId: string, subRecipeId: string, recipes: Map<string, Recipe>): boolean {
  if (recipeId === subRecipeId) return true;
  const seen = new Set<string>();
  const walk = (id: string): boolean => {
    if (id === recipeId) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return (recipes.get(id)?.lines ?? []).some((l) => l.subRecipeId !== null && walk(l.subRecipeId));
  };
  return walk(subRecipeId);
}

// ---------------------------------------------------------------------------
// Menu items
// ---------------------------------------------------------------------------
export type MenuItem = {
  id: string; name: string; price: D | null; recipeId: string | null; servingQty: D; servingUnit: string;
  /** Fried in a fryer: oil cost per order from the fryer calculation, or null when it can't be worked out yet. */
  fryerOil?: { perOrder: D | null };
};
export type MenuCost = {
  cost: D | null; complete: boolean; issues: CostIssue[];
  oil?: D | null;            // fryer oil included in cost (per order)
  margin: D | null;          // price - cost
  foodCostPct: D | null;     // cost / price x 100
};

export function costMenuItem(item: MenuItem, ctx: CostContext, memo = new Map<string, RecipeCost>()): MenuCost {
  if (!item.recipeId || !ctx.recipes.has(item.recipeId)) {
    return { cost: null, complete: false, issues: [{ kind: 'no_recipe', item: item.name }], margin: null, foodCostPct: null };
  }
  const rc = costRecipe(item.recipeId, ctx, [], memo);
  const qty = toYieldUnits(item.servingQty, item.servingUnit, rc.yieldUnit);
  if (qty === null) {
    const issue: CostIssue = { kind: 'unit_mismatch', item: item.name, from: item.servingUnit, to: rc.yieldUnit };
    return { cost: null, complete: false, issues: [issue], margin: null, foodCostPct: null };
  }
  let cost = rc.perYieldUnit.times(qty);
  let complete = rc.complete;
  const issues = [...rc.issues];
  let oil: D | null | undefined;
  if (item.fryerOil) {
    oil = item.fryerOil.perOrder;
    if (oil) cost = cost.plus(oil);
    else { complete = false; issues.push({ kind: 'fryer_oil_pending', item: item.name }); }
  }
  const margin = item.price ? item.price.minus(cost) : null;
  const pct = item.price && item.price.greaterThan(0) ? cost.dividedBy(item.price).times(100) : null;
  return { cost, complete, issues, margin, foodCostPct: pct, oil };
}

// ---------------------------------------------------------------------------
// Weekly P&L (cost side + sales)
// ---------------------------------------------------------------------------
/** What a sale counts as: food (incl. non-alcoholic drinks), alcohol (bar), or not sales at all (gift cards, merch, tips). */
export type SalesCategory = 'food' | 'alcohol' | 'not_sales';
/** fromEvent: billed on an event invoice (not a POS dish). Counted in sales by its category, never "unmatched". */
export type SoldItem = { menuItemId: string | null; itemName: string; quantity: D; netSales: D; category?: SalesCategory; fromEvent?: boolean };
export type OngoingUsage = { ingredientId: string; quantity: D; unit: string }; // per week

export type WeekResult = {
  netSales: D;                  // food + bar sales (gift cards, merchandise etc. excluded)
  foodSales: D;                 // the base for food cost %
  alcoholSales: D;
  notSales: D;                  // gift cards, merchandise, service charges: shown, never in food cost
  purchases: D;                 // food purchases on approved invoices dated in the week (non-food excluded by the caller)
  theoreticalCost: D;           // what the sold items should have cost, plus ongoing food usage
  menuCost: D;
  ongoingCost: D;               // ongoing usage of food ingredients (e.g. fryer oil)
  ongoingNonFoodCost: D;        // ongoing usage of non-food items (e.g. gloves): shown, not in food cost
  actualFoodCostPct: D | null;  // purchases / sales
  theoreticalFoodCostPct: D | null;
  unmatchedSales: { itemName: string; netSales: D; quantity: D }[];
  eventSales: D;                // from event invoices, all categories (already inside the totals above)
  incompleteItems: string[];    // sold items whose recipe cost is incomplete
  ongoingIssues: CostIssue[];
};

export function computeWeek(input: {
  sales: SoldItem[];
  purchases: D;
  menu: Map<string, MenuItem>;
  ongoing: OngoingUsage[];
  ctx: CostContext;
}): WeekResult {
  const memo = new Map<string, RecipeCost>();
  const menuCosts = new Map<string, MenuCost>();
  let netSales = new Decimal(0);
  let foodSales = new Decimal(0);
  let alcoholSales = new Decimal(0);
  let notSales = new Decimal(0);
  let menuCost = new Decimal(0);
  let eventSales = new Decimal(0);
  const unmatched = new Map<string, { itemName: string; netSales: D; quantity: D }>();
  const incomplete = new Set<string>();

  for (const s of input.sales) {
    const category = s.category ?? 'food';
    if (s.fromEvent) eventSales = eventSales.plus(s.netSales);
    if (category === 'not_sales') { notSales = notSales.plus(s.netSales); continue; }
    netSales = netSales.plus(s.netSales);
    if (category === 'alcohol') { alcoholSales = alcoholSales.plus(s.netSales); continue; } // bar: not food cost
    foodSales = foodSales.plus(s.netSales);
    if (s.fromEvent) continue; // event food has no per-dish recipe cost; it isn't a POS item to match
    const item = s.menuItemId ? input.menu.get(s.menuItemId) : undefined;
    if (!item) {
      const u = unmatched.get(s.itemName) ?? { itemName: s.itemName, netSales: new Decimal(0), quantity: new Decimal(0) };
      u.netSales = u.netSales.plus(s.netSales);
      u.quantity = u.quantity.plus(s.quantity);
      unmatched.set(s.itemName, u);
      continue;
    }
    let mc = menuCosts.get(item.id);
    if (!mc) { mc = costMenuItem(item, input.ctx, memo); menuCosts.set(item.id, mc); }
    if (mc.cost) menuCost = menuCost.plus(mc.cost.times(s.quantity));
    if (!mc.complete) incomplete.add(item.name);
  }

  let ongoingCost = new Decimal(0);
  let ongoingNonFoodCost = new Decimal(0);
  const ongoingIssues: CostIssue[] = [];
  for (const o of input.ongoing) {
    const ing = input.ctx.ingredients.get(o.ingredientId);
    if (!ing) continue;
    const base = toIngredientBase(o.quantity, o.unit, ing);
    const price = input.ctx.prices.get(ing.id);
    if (!base.ok) { ongoingIssues.push(conversionIssue(base.issue, ing, o.unit)); continue; }
    if (!price) { ongoingIssues.push({ kind: 'no_price', ingredient: ing.name }); continue; }
    const cost = base.value.times(price).dividedBy(ing.yieldPct.dividedBy(100));
    if (ing.notFood) ongoingNonFoodCost = ongoingNonFoodCost.plus(cost);
    else ongoingCost = ongoingCost.plus(cost);
  }

  const theoretical = menuCost.plus(ongoingCost);
  // Food cost % = food purchases (or usage) / FOOD sales. Bar sales and non-sales would make it look lower than it is.
  const pct = (x: D) => (foodSales.greaterThan(0) ? x.dividedBy(foodSales).times(100) : null);
  return {
    netSales, foodSales, alcoholSales, notSales, purchases: input.purchases, theoreticalCost: theoretical, menuCost, ongoingCost, ongoingNonFoodCost,
    actualFoodCostPct: pct(input.purchases), theoreticalFoodCostPct: pct(theoretical),
    unmatchedSales: [...unmatched.values()].sort((a, b) => b.netSales.comparedTo(a.netSales)), eventSales,
    incompleteItems: [...incomplete].sort(), ongoingIssues,
  };
}

/** Monday-based (or other) week start for a date string YYYY-MM-DD. */
export function weekStart(isoDate: string, weekStartsOn = 1): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  const diff = (d.getUTCDay() - weekStartsOn + 7) % 7;
  d.setUTCDate(d.getUTCDate() - diff);
  return d.toISOString().slice(0, 10);
}
export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const ISSUE_TEXT = (i: CostIssue): string => {
  switch (i.kind) {
    case 'no_price': return `No price yet for ${i.ingredient}. Match it to an invoice line.`;
    case 'needs_density': return `${i.ingredient} is measured by weight and volume. Add its density to convert.`;
    case 'needs_each_weight': return `${i.ingredient} is counted in pieces in one place and weighed in another. Add the weight of one piece on the ingredient (e.g. 1 onion ≈ 8 oz).`;
    case 'unit_mismatch': return `${i.item}: can’t convert ${i.from} to ${i.to}.`;
    case 'missing_quantity': return `${i.item}: amount missing.`;
    case 'unlinked_line': return `“${i.text}” isn’t linked to an ingredient yet.`;
    case 'cycle': return `${i.recipe} uses itself (directly or through another recipe).`;
    case 'no_recipe': return `${i.item} has nothing added yet.`;
    case 'fryer_oil_pending': return `Fryer oil not included yet for ${i.item} (see Equipment).`;
  }
};

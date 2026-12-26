// Weekly recap: where food-cost money went last week, ranked in dollars, each with one thing to do about it.
// Pure and deterministic: every number comes from approved invoices, recipes and imported sales through the costing
// engine. Nothing is estimated beyond what is stated in the text ("if you sell the same number"), and no AI is used.
import { Decimal } from './decimal';
import { addDays, costMenuItem, toIngredientBase, type CostContext, type MenuItem, type OngoingUsage, type RecipeCost, type SoldItem } from './costing';
import { convert, dimensionOf, normalizeUnit } from './units';
import { formatDate, formatMoney, formatPct } from './format';
import { ingredientPrices } from './display';
import { cheaperSupplier, type SupplierPrice } from './insights';

type D = Decimal;
const ZERO = new Decimal(0);

export type RecapItem = {
  kind: 'price' | 'usage' | 'menu' | 'supplier' | 'saving';
  /** Dollars per week this item is worth (cost added, or money left on the table). */
  weekly: string;
  title: string;
  detail: string;
  href: string;
};

export type Recap = {
  version: 1;
  weekStart: string;
  weekEnd: string;
  computedAt: string;
  hasSales: boolean;
  foodSales: string;
  purchases: string;
  theoretical: string;
  actualPct: string | null;
  theoreticalPct: string | null;
  target: string;
  headline: string;
  /** Up to three leaks, biggest first. */
  items: RecapItem[];
  /** Up to two pieces of good news (prices that went down). */
  savings: RecapItem[];
  notes: string[];
};

// Thresholds: below these an item is noise, not worth a Monday-morning line.
const MIN_PRICE_IMPACT = new Decimal(5);   // $/week
const MIN_PRICE_CHANGE = new Decimal(3);   // %
const MIN_USAGE_GAP = new Decimal(15);     // $/week
const MIN_USAGE_GAP_PCT = new Decimal(12); // % of what recipes used
const MAX_RAISE = new Decimal('1.10');     // suggest at most +10% on a menu price
export const PRICE_BASELINE_DAYS = 56;     // compare ingredient prices with 8 weeks earlier
export const USAGE_WINDOW_DAYS = 28;       // compare purchases with recipe usage over 4 weeks
export const SUPPLIER_WINDOW_DAYS = 60;    // compare suppliers you bought the same item from in the last 60 days

function toYield(qty: D, unit: string, yieldUnit: string): D | null {
  if (unit === 'portion' || yieldUnit === 'portion') return unit === yieldUnit ? qty : null;
  const a = normalizeUnit(unit), b = normalizeUnit(yieldUnit);
  if (!a || !b || dimensionOf(a) !== dimensionOf(b)) return null;
  return convert(qty, a, b);
}

/**
 * Adds the as-purchased amount (base units: g / ml / ea, after trim yield) of every ingredient in `qty` yield units of
 * a recipe to `out`. Follows sub-recipes and attached add-ons (marinades) the same way the cost engine does. Lines the
 * engine can't cost are skipped here too; the menu item is then marked incomplete by the engine.
 */
export function recipeUsage(recipeId: string, qty: D, ctx: CostContext, out: Map<string, D>, stack: string[] = []): Map<string, D> {
  const recipe = ctx.recipes.get(recipeId);
  if (!recipe || stack.includes(recipeId) || !recipe.yieldQty.greaterThan(0)) return out;
  const factor = qty.dividedBy(recipe.yieldQty);
  const next = [...stack, recipeId];
  for (const l of recipe.lines) {
    if (!l.quantity || !l.unit || !l.quantity.greaterThan(0)) continue;
    if (l.ingredientId) {
      const ing = ctx.ingredients.get(l.ingredientId);
      if (!ing) continue;
      const base = toIngredientBase(l.quantity, l.unit, ing);
      if (!base.ok) continue;
      const raw = base.value.dividedBy(ing.yieldPct.dividedBy(100)).times(factor);
      out.set(ing.id, (out.get(ing.id) ?? ZERO).plus(raw));
      for (const a of ing.addons ?? []) {
        const addon = ctx.recipes.get(a.recipeId);
        const covered = toIngredientBase(a.coversQty, a.coversUnit, ing);
        if (!addon || !covered.ok || covered.value.isZero()) continue;
        recipeUsage(a.recipeId, addon.yieldQty.times(a.batches).times(raw).dividedBy(covered.value), ctx, out, next);
      }
    } else if (l.subRecipeId) {
      const sub = ctx.recipes.get(l.subRecipeId);
      const q = sub ? toYield(l.quantity, l.unit, sub.yieldUnit) : null;
      if (sub && q) recipeUsage(sub.id, q.times(factor), ctx, out, next);
    }
  }
  return out;
}

/** Ingredient usage (base units) for a list of sold items. Only food sales count (bar drinks aren't food cost). */
export function salesUsage(sales: SoldItem[], menu: Map<string, MenuItem>, ctx: CostContext, ongoingWeekly: OngoingUsage[] = [], weeks = 0): Map<string, D> {
  const out = new Map<string, D>();
  for (const s of sales) {
    if ((s.category ?? 'food') !== 'food' || !s.menuItemId) continue;
    const item = menu.get(s.menuItemId);
    const recipe = item?.recipeId ? ctx.recipes.get(item.recipeId) : undefined;
    if (!item || !recipe) continue;
    const perPortion = toYield(item.servingQty, item.servingUnit, recipe.yieldUnit);
    if (perPortion) recipeUsage(recipe.id, perPortion.times(s.quantity), ctx, out);
  }
  for (const o of ongoingWeekly) {
    const ing = ctx.ingredients.get(o.ingredientId);
    if (!ing || ing.notFood || weeks <= 0) continue;
    const base = toIngredientBase(o.quantity, o.unit, ing);
    if (base.ok) out.set(ing.id, (out.get(ing.id) ?? ZERO).plus(base.value.dividedBy(ing.yieldPct.dividedBy(100)).times(weeks)));
  }
  return out;
}

const pctChange = (now: D, then: D) => now.minus(then).dividedBy(then).times(100);
const money0 = (d: D) => formatMoney(d, 'USD', 0);
const short = (iso: string) => formatDate(iso, { month: 'short', day: 'numeric' });

/** Rounds a price up to the next 50 cents. */
export function roundUpHalfDollar(d: D): D {
  return d.times(2).ceil().dividedBy(2);
}

export function buildRecap(input: {
  weekStart: string;
  /** From the weekly P&L for the same week (so the recap and the P&L always agree). */
  week: { foodSales: D; purchases: D; theoretical: D; actualPct: D | null; theoreticalPct: D | null; incomplete: string[]; unmatchedCount: number; salesRows: number };
  target: D;
  /** Recipes, ingredients and prices as of the last day of the week. */
  ctx: CostContext;
  menu: Map<string, MenuItem>;
  /** Food and bar sales for the week, per menu item. */
  weekSales: SoldItem[];
  /** Sales for the 4 weeks ending with this week (for the purchases-vs-recipes comparison). */
  windowSales: SoldItem[];
  ongoingWeekly: OngoingUsage[];
  /** Food purchases on approved invoices in the same 4 weeks, per ingredient (sum of line totals). */
  windowPurchases: Map<string, D>;
  /** Ingredients whose purchases can't be compared with recipe usage (fryer oil: used per fryer change, not per recipe). */
  skipUsage?: Set<string>;
  /** Latest price per base unit from each supplier an item was bought from in the last SUPPLIER_WINDOW_DAYS. */
  supplierPrices?: Map<string, SupplierPrice[]>;
  /** Prices per base unit as of PRICE_BASELINE_DAYS before the week's last day. */
  pricesThen: Map<string, D>;
  computedAt: string;
}): Recap {
  const weekEnd = addDays(input.weekStart, 6);
  const baselineDate = addDays(weekEnd, -PRICE_BASELINE_DAYS);
  const windowStart = addDays(weekEnd, -(USAGE_WINDOW_DAYS - 1));
  const { ctx, week, target } = input;
  const name = (id: string) => ctx.ingredients.get(id)?.name ?? 'An ingredient';
  const base: Omit<Recap, 'headline' | 'items' | 'savings' | 'notes' | 'hasSales'> = {
    version: 1, weekStart: input.weekStart, weekEnd, computedAt: input.computedAt,
    foodSales: week.foodSales.toFixed(), purchases: week.purchases.toFixed(), theoretical: week.theoretical.toFixed(),
    actualPct: week.actualPct?.toFixed() ?? null, theoreticalPct: week.theoreticalPct?.toFixed() ?? null, target: target.toFixed(),
  };
  if (week.salesRows === 0 || !week.foodSales.greaterThan(0)) {
    return { ...base, hasSales: false, headline: `No sales were imported for ${short(input.weekStart)} – ${short(weekEnd)}, so there’s no recap for that week. Import your sales to get one.`, items: [], savings: [], notes: [] };
  }

  const items: (RecapItem & { w: D })[] = [];
  const savings: (RecapItem & { w: D })[] = [];

  // 1. Ingredient price changes, priced on what last week's dishes actually used.
  const weekUsage = salesUsage(input.weekSales, input.menu, ctx, input.ongoingWeekly, 1);
  for (const [id, used] of weekUsage) {
    const now = ctx.prices.get(id), then = input.pricesThen.get(id);
    if (!now || !then || !then.greaterThan(0) || now.equals(then)) continue;
    const change = pctChange(now, then);
    const impact = used.times(now.minus(then));
    if (impact.abs().lessThan(MIN_PRICE_IMPACT) || change.abs().lessThan(MIN_PRICE_CHANGE)) continue;
    if (impact.greaterThan(0)) {
      items.push({ kind: 'price', w: impact, weekly: impact.toFixed(2), href: `/ingredients/${id}`,
        title: `${name(id)}: price up ${formatPct(change)} since ${short(baselineDate)}`,
        detail: `That added about ${money0(impact)} to what last week’s dishes cost. Ask your supplier about it, compare another supplier, or look at the menu prices of the dishes that use it.` });
    } else {
      savings.push({ kind: 'saving', w: impact.abs(), weekly: impact.abs().toFixed(2), href: `/ingredients/${id}`,
        title: `${name(id)}: price down ${formatPct(change.abs())} since ${short(baselineDate)}`,
        detail: `That saved about ${money0(impact.abs())} on last week’s dishes.` });
    }
  }

  // 1b. The same item cheaper from another supplier the restaurant already buys from, priced on last week's usage.
  for (const [id, list] of input.supplierPrices ?? []) {
    const c = cheaperSupplier(list);
    const used = weekUsage.get(id), ing = ctx.ingredients.get(id);
    if (!c || !used || !ing) continue;
    const weekly = used.times(c.current.cost.minus(c.cheaper.cost));
    if (weekly.lessThan(MIN_PRICE_IMPACT)) continue;
    const per = (cost: D) => ingredientPrices(cost, ing.dimension)[0]?.text ?? formatMoney(cost);
    items.push({ kind: 'supplier', w: weekly, weekly: weekly.toFixed(2), href: `/ingredients/${id}`,
      title: `${name(id)}: ${formatPct(c.savingPct)} cheaper from ${c.cheaper.supplier}`,
      detail: `You last paid ${c.current.supplier} ${per(c.current.cost)} (${short(c.current.date)}); ${c.cheaper.supplier} charged ${per(c.cheaper.cost)} (${short(c.cheaper.date)}). At last week’s usage that’s about ${money0(weekly.times(52).dividedBy(12))} a month, if it’s the same quality.` });
  }

  // 2. Bought vs used over 4 weeks (one week swings too much with delivery days).
  const windowUsage = salesUsage(input.windowSales, input.menu, ctx, input.ongoingWeekly, 4);
  for (const [id, bought] of input.windowPurchases) {
    if (input.skipUsage?.has(id)) continue;
    const used = windowUsage.get(id), price = ctx.prices.get(id);
    if (!used || !price || !used.greaterThan(0)) continue;
    const usedCost = used.times(price);
    const gapWeekly = bought.minus(usedCost).dividedBy(4);
    if (gapWeekly.lessThan(MIN_USAGE_GAP) || bought.minus(usedCost).dividedBy(usedCost).times(100).lessThan(MIN_USAGE_GAP_PCT)) continue;
    items.push({ kind: 'usage', w: gapWeekly, weekly: gapWeekly.toFixed(2), href: `/ingredients/${id}`,
      title: `You bought about ${money0(gapWeekly)} a week more ${name(id)} than your recipes used`,
      detail: `${short(windowStart)} – ${short(weekEnd)}: bought ${money0(bought)}, the dishes you sold used ${money0(usedCost)}. Check portions, waste and the amounts in your recipes (stock you’re holding counts here too).` });
  }

  // 3. Dishes sold above the food cost target: a modest price raise, with what it would bring in.
  const sold = new Map<string, D>();
  for (const s of input.weekSales) if ((s.category ?? 'food') === 'food' && s.menuItemId) sold.set(s.menuItemId, (sold.get(s.menuItemId) ?? ZERO).plus(s.quantity));
  const memo = new Map<string, RecipeCost>();
  for (const [id, qty] of sold) {
    const item = input.menu.get(id);
    if (!item?.price || !qty.greaterThan(0)) continue;
    const mc = costMenuItem(item, ctx, memo);
    if (!mc.complete || !mc.cost || !mc.foodCostPct || !mc.foodCostPct.greaterThan(target)) continue;
    const forTarget = mc.cost.dividedBy(target.dividedBy(100));
    const cap = item.price.times(MAX_RAISE);
    let suggested = roundUpHalfDollar(Decimal.min(forTarget, cap));
    if (suggested.greaterThan(cap)) suggested = suggested.minus('0.5'); // rounding never takes it past +10%
    if (!suggested.greaterThan(item.price)) continue;
    const weekly = suggested.minus(item.price).times(qty);
    const monthly = weekly.times(52).dividedBy(12);
    items.push({ kind: 'menu', w: weekly, weekly: weekly.toFixed(2), href: '/menu',
      title: `Raise ${item.name} from ${formatMoney(item.price)} to ${formatMoney(suggested)}`,
      detail: `It’s at ${formatPct(mc.foodCostPct)} food cost (target ${formatPct(target)}). At ${formatMoney(suggested)} it would be ${formatPct(mc.cost.dividedBy(suggested).times(100))}: about ${money0(monthly)} more a month if you sell the same number (${qty.toFixed()} last week).` });
  }

  const byWeekly = (a: { w: D }, b: { w: D }) => b.w.comparedTo(a.w);
  const strip = (x: RecapItem & { w: D }): RecapItem => ({ kind: x.kind, weekly: x.weekly, title: x.title, detail: x.detail, href: x.href });

  // Headline: the week's numbers in one or two sentences.
  const gap = week.purchases.minus(week.theoretical);
  // No approved invoices: food purchases are unknown (not $0), so no food cost % and no bought-vs-used comparison.
  const purchasesKnown = week.actualPct !== null;
  let headline = purchasesKnown
    ? `Food cost was ${formatPct(week.actualPct)} last week (target ${formatPct(target)}) on ${formatMoney(week.foodSales, 'USD', 0)} of food sales.`
    : `Food cost for last week isn't known yet: no invoices for it have been approved. Food sales were ${formatMoney(week.foodSales, 'USD', 0)}.`;
  if (purchasesKnown && week.theoretical.greaterThan(0)) {
    headline += gap.greaterThan(0)
      ? ` You bought ${money0(gap)} more food than the dishes you sold should have used (recipes say ${formatPct(week.theoreticalPct)}).`
      : ` You bought ${money0(gap.abs())} less food than the dishes you sold used (recipes say ${formatPct(week.theoreticalPct)}), so you likely used stock from earlier weeks.`;
  }
  const notes: string[] = [];
  if (week.incomplete.length) notes.push(`${week.incomplete.length} dish${week.incomplete.length === 1 ? '' : 'es'} you sold ${week.incomplete.length === 1 ? 'isn’t' : 'aren’t'} fully costed yet (${week.incomplete.slice(0, 3).join(', ')}${week.incomplete.length > 3 ? '…' : ''}), so recipe-based numbers are understated.`);
  if (week.unmatchedCount) notes.push(`${week.unmatchedCount} item${week.unmatchedCount === 1 ? '' : 's'} sold ${week.unmatchedCount === 1 ? 'isn’t' : 'aren’t'} matched to your menu, so ${week.unmatchedCount === 1 ? 'it’s' : 'they’re'} left out of recipe costs.`);
  if (!items.length) notes.push('Nothing stood out: no big price rises, no ingredient bought well beyond what your recipes used, and no dish over target that a small price change would fix.');

  return { ...base, hasSales: true, headline, items: items.sort(byWeekly).slice(0, 3).map(strip), savings: savings.sort(byWeekly).slice(0, 2).map(strip), notes };
}

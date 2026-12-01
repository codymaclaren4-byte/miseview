import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Decimal, parseAmount } from '@/core/decimal';
import type { CostContext, IngredientInfo, MenuItem, Recipe } from '@/core/costing';
import type { Dimension } from '@/core/units';
import type { Database } from '@/lib/supabase/database.types';
import { loadFryerOil, type FryerOil } from '@/lib/equipment/oil';
import { fetchAll } from '@/lib/supabase/paging';

export type LoadedCosting = {
  ctx: CostContext;
  menu: Map<string, MenuItem>;
  priceInfo: Map<string, { invoiceDate: string | null; supplier: string | null }>;
  fryerOil: FryerOil;
};

const num = (v: unknown) => parseAmount(v as string);

/**
 * Everything needed to cost recipes and menu items for one organization, with ingredient
 * prices as of `asOf` (YYYY-MM-DD): the most recent approved purchase on or before that date.
 * Uses the caller's client, so row-level security applies.
 */
export async function loadCosting(supabase: SupabaseClient<Database>, orgId: string, asOf: string): Promise<LoadedCosting> {
  // Every list is paged: the API returns at most 1,000 rows per request, and a partial list would understate costs.
  const [ings, recipes, lines, prices, menu, addons] = await Promise.all([
    fetchAll((a, b) => supabase.from('ingredients').select('id, name, dimension, density_g_per_ml, yield_pct, not_food, each_weight_g').eq('org_id', orgId).order('id').range(a, b)),
    fetchAll((a, b) => supabase.from('recipes').select('id, name, yield_qty, yield_unit').eq('org_id', orgId).order('id').range(a, b)),
    fetchAll((a, b) => supabase.from('recipe_lines').select('id, recipe_id, position, ingredient_id, sub_recipe_id, raw_text, quantity, unit').eq('org_id', orgId).order('recipe_id').order('position').order('id').range(a, b)),
    fetchAll((a, b) => supabase.rpc('ingredient_prices_as_of', { p_org: orgId, p_date: asOf }).order('ingredient_id').range(a, b)),
    fetchAll((a, b) => supabase.from('menu_items').select('id, name, price, recipe_id, serving_qty, serving_unit').eq('org_id', orgId).order('id').range(a, b)),
    fetchAll((a, b) => supabase.from('ingredient_addons').select('ingredient_id, addon_recipe_id, batches, covers_qty, covers_unit').eq('org_id', orgId).order('id').range(a, b)),
  ]);

  const ingredients = new Map<string, IngredientInfo>((ings ?? []).map((i) => [i.id, {
    id: i.id, name: i.name, dimension: i.dimension as Dimension, densityGPerMl: num(i.density_g_per_ml), yieldPct: num(i.yield_pct) ?? new Decimal(100), notFood: i.not_food, eachWeightG: num(i.each_weight_g),
  }]));
  for (const a of addons ?? []) {
    const ing = ingredients.get(a.ingredient_id);
    const batches = num(a.batches), coversQty = num(a.covers_qty);
    if (!ing || !batches || !coversQty) continue;
    (ing.addons ??= []).push({ recipeId: a.addon_recipe_id, batches, coversQty, coversUnit: a.covers_unit });
  }
  const recipeMap =new Map<string, Recipe>((recipes ?? []).map((r) => [r.id, {
    id: r.id, name: r.name, yieldQty: num(r.yield_qty) ?? new Decimal(1), yieldUnit: r.yield_unit, lines: [],
  }]));
  for (const l of lines ?? []) {
    recipeMap.get(l.recipe_id)?.lines.push({
      id: l.id, ingredientId: l.ingredient_id, subRecipeId: l.sub_recipe_id, rawText: l.raw_text, quantity: num(l.quantity), unit: l.unit,
    });
  }
  const priceMap = new Map<string, Decimal>();
  const priceInfo = new Map<string, { invoiceDate: string | null; supplier: string | null }>();
  for (const p of prices ?? []) {
    const v = parseAmount(p.cost_per_base);
    if (v && v.greaterThan(0)) { priceMap.set(p.ingredient_id, v); priceInfo.set(p.ingredient_id, { invoiceDate: p.invoice_date, supplier: p.supplier_name }); }
  }
  // Fryer oil per fried order (8-week window ending asOf). Items in a fryer without a number yet are marked pending.
  const fryerOil = await loadFryerOil(supabase, orgId, asOf, ingredients, priceMap);
  const menuMap = new Map<string, MenuItem>((menu ?? []).map((m) => [m.id, {
    id: m.id, name: m.name, price: num(m.price), recipeId: m.recipe_id, servingQty: num(m.serving_qty) ?? new Decimal(1), servingUnit: m.serving_unit,
    fryerOil: fryerOil.friedItems.has(m.id) ? { perOrder: fryerOil.perOrder.get(m.id) ?? null } : undefined,
  }]));
  return { ctx: { recipes: recipeMap, ingredients, prices: priceMap }, menu: menuMap, priceInfo, fryerOil };
}

export const today = () => new Date().toISOString().slice(0, 10);

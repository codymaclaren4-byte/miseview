import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

type Client = SupabaseClient<Database>;
const names = (rows: { name: string }[] | null | undefined) => [...new Set((rows ?? []).map((r) => r.name))];
function list(label: string, items: string[]) {
  if (!items.length) return null;
  const shown = items.slice(0, 4).join(', ');
  return `${label}: ${shown}${items.length > 4 ? ` and ${items.length - 4} more` : ''}`;
}

/** Where a recipe line points: a menu item's parts list is named after the menu item. */
async function usedInRecipes(supabase: Client, column: 'ingredient_id' | 'sub_recipe_id', id: string) {
  const { data } = await supabase.from('recipe_lines')
    .select('recipes!recipe_lines_recipe_id_fkey(id, name, is_plate)').eq(column, id).limit(200);
  const recipes = (data ?? []).flatMap((r) => (r.recipes ? [r.recipes] : []));
  const plateIds = recipes.filter((r) => r.is_plate).map((r) => r.id);
  let menu: { name: string }[] = [];
  if (plateIds.length) {
    const { data: m } = await supabase.from('menu_items').select('name').in('recipe_id', plateIds);
    menu = m ?? [];
  }
  return { recipes: names(recipes.filter((r) => !r.is_plate)), menu: names(menu) };
}

/** Everything that would break or silently change if this ingredient were deleted. Empty = safe. */
export async function ingredientDependents(supabase: Client, id: string): Promise<string[]> {
  const [used, { data: addons }, { data: fryers }, { data: ongoing }, { count: outCount }] = await Promise.all([
    usedInRecipes(supabase, 'ingredient_id', id),
    supabase.from('ingredient_addons').select('recipes(name)').eq('ingredient_id', id).limit(50),
    supabase.from('equipment').select('name').eq('oil_ingredient_id', id).limit(50),
    supabase.from('ongoing_usage').select('note').eq('ingredient_id', id).limit(50),
    supabase.from('stock_out').select('id', { count: 'exact', head: true }).eq('ingredient_id', id), // removed entries too: kept for history
  ]);
  return [
    list('Recipes', used.recipes),
    list('Menu items', used.menu),
    list('Attached costs', names((addons ?? []).flatMap((a) => (a.recipes ? [a.recipes] : [])))),
    list('Fryer oil for', names(fryers)),
    ongoing?.length ? `Weekly usage (${ongoing.length} entr${ongoing.length === 1 ? 'y' : 'ies'}, e.g. butter on the flat-top)` : null,
    outCount ? `Sold or moved out (${outCount} entr${outCount === 1 ? 'y' : 'ies'})` : null,
  ].filter((x): x is string => x !== null);
}

export async function recipeDependents(supabase: Client, id: string): Promise<string[]> {
  const [used, { data: addons }] = await Promise.all([
    usedInRecipes(supabase, 'sub_recipe_id', id),
    supabase.from('ingredient_addons').select('ingredients(name)').eq('addon_recipe_id', id).limit(50),
  ]);
  return [
    list('Recipes', used.recipes),
    list('Menu items', used.menu),
    list('Attached to ingredients', names((addons ?? []).flatMap((a) => (a.ingredients ? [a.ingredients] : [])))),
  ].filter((x): x is string => x !== null);
}

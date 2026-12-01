import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { fetchAllData } from '@/lib/supabase/paging';
import type { EditorIngredient, EditorRecipe } from './RecipeEditor';

export async function editorLists(supabase: SupabaseClient<Database>, orgId: string) {
  const [{ data: ings }, { data: preps }] = await Promise.all([
    fetchAllData((a, b) => supabase.from('ingredients').select('id, name, dimension, archived').eq('org_id', orgId).order('name').order('id').range(a, b)),
    fetchAllData((a, b) => supabase.from('recipes').select('id, name, yield_unit, is_prep').eq('org_id', orgId).eq('is_plate', false).order('name').order('id').range(a, b)),
  ]);
  return {
    ingredients: (ings ?? []).map((i) => ({ id: i.id, name: i.name, dimension: i.dimension, hidden: i.archived })) as EditorIngredient[],
    recipes: (preps ?? []).map((r) => ({ id: r.id, name: r.name, yieldUnit: r.yield_unit, hidden: !r.is_prep })) as EditorRecipe[],
  };
}

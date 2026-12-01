import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { fetchAllData } from '@/lib/supabase/paging';
import type { EditorIngredient, EditorRecipe } from './RecipeEditor';

export async function editorLists(supabase: SupabaseClient<Database>, orgId: string) {
  const [{ data: ings }, { data: preps }] = await Promise.all([
    fetchAllData((a, b) => supabase.from('ingredients').select('id, name, dimension').eq('org_id', orgId).eq('archived', false).order('name').order('id').range(a, b)),
    fetchAllData((a, b) => supabase.from('recipes').select('id, name, yield_unit').eq('org_id', orgId).eq('is_prep', true).order('name').order('id').range(a, b)),
  ]);
  return {
    ingredients: (ings ?? []).map((i) => ({ id: i.id, name: i.name, dimension: i.dimension })) as EditorIngredient[],
    recipes: (preps ?? []).map((r) => ({ id: r.id, name: r.name, yieldUnit: r.yield_unit })) as EditorRecipe[],
  };
}

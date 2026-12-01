'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace';
import { parseAmount } from '@/core/decimal';
import { YIELD_UNITS, wouldCreateCycle } from '@/core/costing';
import { keyOf } from '@/core/matching';
import { loadCosting, today } from '@/lib/costing/context';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const uuid = z.uuid();
const qty = z.string().trim().max(20).refine((s) => s === '' || (parseAmount(s)?.greaterThan(0) ?? false), 'Amounts must be numbers greater than zero, e.g. 2 or 0.5.');

const LineSchema = z.object({
  ingredient_id: z.union([uuid, z.literal('')]).default(''),
  sub_recipe_id: z.union([uuid, z.literal('')]).default(''),
  raw_text: z.string().trim().max(300).default(''),
  quantity: qty.default(''),
  unit: z.union([z.enum(YIELD_UNITS), z.literal('')]).default(''),
  note: z.string().trim().max(200).default(''),
}).refine((l) => !(l.ingredient_id && l.sub_recipe_id), 'A line can be an ingredient or a recipe, not both.')
  .refine((l) => l.ingredient_id || l.sub_recipe_id || l.raw_text, 'Each line needs an ingredient.')
  .refine((l) => !l.quantity || l.unit, 'Choose a unit for each amount.')
  .refine((l) => !(l.ingredient_id && l.unit === 'portion'), '“Portions” is only for prep recipes, not ingredients.');

const RecipeSchema = z.object({
  name: z.string().trim().min(1, 'Name the recipe.').max(160),
  is_prep: z.boolean(),
  yield_qty: z.string().trim().refine((s) => parseAmount(s)?.greaterThan(0) ?? false, 'Yield must be a number greater than zero.'),
  yield_unit: z.enum(YIELD_UNITS),
  category: z.string().trim().max(60).default(''),
  notes: z.string().trim().max(4000).default(''),
  status: z.enum(['draft', 'active']).default('active'),
  lines: z.array(LineSchema).max(200),
});
export type RecipeInput = z.input<typeof RecipeSchema>;

export async function saveRecipe(id: string | null, input: RecipeInput): Promise<Result<{ id: string }>> {
  const ws = await requireWorkspace();
  if (id !== null && !uuid.safeParse(id).success) return { ok: false, error: 'Recipe not found.' };
  const p = RecipeSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the recipe.' };
  const r = p.data;
  const supabase = await createClient();
  if (id) {
    const { data: existing } = await supabase.from('recipes').select('is_plate').eq('id', id).maybeSingle();
    if (existing?.is_plate) return { ok: false, error: 'This is a menu item’s parts list. Edit it on the Menu page.' };
  }

  // A recipe can't include itself, directly or through another recipe.
  if (r.lines.some((l) => l.sub_recipe_id)) {
    const { ctx } = await loadCosting(supabase, ws.org.id, today());
    const selfId = id ?? '00000000-0000-0000-0000-000000000000';
    const recipes = new Map(ctx.recipes);
    for (const l of r.lines) {
      if (l.sub_recipe_id && (l.sub_recipe_id === selfId || wouldCreateCycle(selfId, l.sub_recipe_id, recipes))) {
        return { ok: false, error: `“${recipes.get(l.sub_recipe_id)?.name ?? 'That recipe'}” already uses this recipe, so it can’t be used inside it.` };
      }
    }
  }
  const { data, error } = await supabase.rpc('save_recipe', {
    p_org: ws.org.id,
    p_recipe: id as unknown as string,
    p_header: { name: r.name, name_key: keyOf(r.name) || r.name.toLowerCase(), is_prep: r.is_prep, yield_qty: r.yield_qty, yield_unit: r.yield_unit, category: r.category, notes: r.notes, status: r.status },
    p_lines: r.lines.map((l) => ({ ...l, unit: l.unit })),
  });
  if (error || !data) {
    if (error?.code === '23505') return { ok: false, error: 'A recipe with that name already exists.' };
    if (error?.code === '42501') return { ok: false, error: 'You don’t have permission to edit recipes.' };
    console.error('save_recipe failed', error?.code, error?.message);
    return { ok: false, error: 'Could not save the recipe. Please check the lines and try again.' };
  }
  revalidatePath('/recipes');
  revalidatePath(`/recipes/${data}`);
  revalidatePath('/menu');
  return { ok: true, id: data };
}

export async function deleteRecipe(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Recipe not found.' };
  const supabase = await createClient();
  // A menu item's parts list is deleted with the menu item, not here.
  const { data, error } = await supabase.from('recipes').delete().eq('id', id).eq('is_plate', false).select('id');
  if (error?.code === '23503') return { ok: false, error: 'This recipe is used inside another recipe. Remove it there first.' };
  if (error || !data?.length) return { ok: false, error: 'Could not delete the recipe.' };
  revalidatePath('/recipes');
  revalidatePath('/menu');
  redirect('/recipes?notice=deleted');
}

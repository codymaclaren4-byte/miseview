'use server';

import { changedSince, CONFLICT, updatedAt } from '@/lib/concurrency';
import { recipeDependents } from '@/lib/costing/dependents';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace';
import { normalizeAmount } from '@/core/quantity';
import { firstIssue } from '@/lib/forms';
import { YIELD_UNITS, wouldCreateCycle } from '@/core/costing';
import { keyOf } from '@/core/matching';
import { loadCosting, today } from '@/lib/costing/context';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const uuid = z.uuid();
const qty = z.string().trim().max(20).refine((s) => s === '' || normalizeAmount(s) !== null, 'Amounts must be greater than zero, e.g. 2, 0.5 or 1 1/2.');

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
  yield_qty: z.string().trim().max(20).refine((s) => normalizeAmount(s) !== null, 'Yield must be a number greater than zero, e.g. 2 or 1 1/2.'),
  yield_unit: z.enum(YIELD_UNITS),
  category: z.string().trim().max(60).default(''),
  notes: z.string().trim().max(4000).default(''),
  status: z.enum(['draft', 'active']).default('active'),
  lines: z.array(LineSchema).max(200),
});
export type RecipeInput = z.input<typeof RecipeSchema>;

export async function saveRecipe(id: string | null, input: RecipeInput, loadedAt?: string | null): Promise<Result<{ id: string; updatedAt?: string | null }>> {
  const ws = await requireWorkspace();
  if (id !== null && !uuid.safeParse(id).success) return { ok: false, error: 'Recipe not found.' };
  const p = RecipeSchema.safeParse(input);
  if (!p.success) return { ok: false, error: firstIssue(p.error, 'Check the recipe.', { lines: 'Line' }) };
  const r = p.data;
  const supabase = await createClient();
  if (id) {
    const { data: existing } = await supabase.from('recipes').select('is_plate').eq('id', id).maybeSingle();
    if (existing?.is_plate) return { ok: false, error: 'This is a menu item’s parts list. Edit it on the Menu page.' };
    if (await changedSince(supabase as never, 'recipes', id, loadedAt)) return { ok: false, error: CONFLICT };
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
    p_header: { name: r.name, name_key: keyOf(r.name) || r.name.toLowerCase(), is_prep: r.is_prep, yield_qty: normalizeAmount(r.yield_qty), yield_unit: r.yield_unit, category: r.category, notes: r.notes, status: r.status },
    p_lines: r.lines.map((l) => ({ ...l, quantity: l.quantity ? normalizeAmount(l.quantity) : '', unit: l.unit })),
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
  return { ok: true, id: data, updatedAt: await updatedAt(supabase as never, 'recipes', data) };
}

export async function deleteRecipe(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Recipe not found.' };
  const ws = await requireWorkspace();
  if (!['owner', 'manager'].includes(ws.org.role)) return { ok: false, error: 'Only owners and managers can delete recipes.' };
  const supabase = await createClient();
  // A marinade attached to chicken would silently stop being charged, so say what still uses it.
  const deps = await recipeDependents(supabase, id);
  if (deps.length) return { ok: false, error: `This recipe is still used. Remove it from these first. ${deps.join('. ')}.` };
  // A menu item's parts list is deleted with the menu item, not here.
  const { data, error } = await supabase.from('recipes').delete().eq('id', id).eq('is_plate', false).select('id');
  if (error?.code === '23503') return { ok: false, error: 'This recipe is used inside another recipe. Remove it there first.' };
  if (error || !data?.length) return { ok: false, error: 'Could not delete the recipe.' };
  revalidatePath('/recipes');
  revalidatePath('/menu');
  redirect('/recipes?notice=deleted');
}

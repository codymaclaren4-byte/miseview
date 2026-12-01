'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace';
import { parseAmount } from '@/core/decimal';
import { YIELD_UNITS } from '@/core/costing';
import { keyOf } from '@/core/matching';
import { dbNum } from '@/lib/supabase/numeric';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const uuid = z.uuid();

const MenuSchema = z.object({
  name: z.string().trim().min(1, 'Name the menu item.').max(160),
  price: z.string().trim().max(12).refine((s) => s === '' || (parseAmount(s.replace(/^\$/, ''))?.greaterThanOrEqualTo(0) ?? false), 'Enter a price like 12.50.'),
  recipe_id: z.union([uuid, z.literal('')]),
  serving_qty: z.string().trim().refine((s) => parseAmount(s)?.greaterThan(0) ?? false, 'Serving size must be greater than zero.'),
  serving_unit: z.enum(YIELD_UNITS),
  category: z.string().trim().max(60).default(''),
  active: z.boolean().default(true),
});
export type MenuInput = z.input<typeof MenuSchema>;

export async function saveMenuItem(id: string | null, input: MenuInput): Promise<Result<{ id: string }>> {
  const ws = await requireWorkspace();
  if (id !== null && !uuid.safeParse(id).success) return { ok: false, error: 'Menu item not found.' };
  const p = MenuSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the values.' };
  const v = p.data;
  const row = {
    name: v.name, name_key: keyOf(v.name) || v.name.toLowerCase(),
    price: dbNum(v.price ? parseAmount(v.price.replace(/^\$/, '')) : null, 2),
    recipe_id: v.recipe_id || null, serving_qty: dbNum(parseAmount(v.serving_qty), 4) as number, serving_unit: v.serving_unit,
    category: v.category || null, active: v.active,
  };
  const supabase = await createClient();
  const q = id
    ? supabase.from('menu_items').update(row).eq('id', id).select('id').single()
    : supabase.from('menu_items').insert({ org_id: ws.org.id, ...row }).select('id').single();
  const { data, error } = await q;
  if (error || !data) {
    if (error?.code === '23505') return { ok: false, error: 'A menu item with that name already exists.' };
    if (error?.code === '42501') return { ok: false, error: 'You don’t have permission to edit the menu.' };
    return { ok: false, error: 'Could not save the menu item.' };
  }
  revalidatePath('/menu');
  return { ok: true, id: data.id };
}

export async function deleteMenuItem(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Menu item not found.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('menu_items').delete().eq('id', id).select('id');
  if (error || !data?.length) return { ok: false, error: 'Could not delete the menu item.' };
  revalidatePath('/menu');
  return { ok: true };
}

export async function setFoodCostTarget(pct: string): Promise<Result> {
  const ws = await requireWorkspace();
  const d = parseAmount(pct);
  if (!d || !d.greaterThan(0) || !d.lessThan(100)) return { ok: false, error: 'Enter a target between 1 and 99%.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('organizations').update({ target_food_cost_pct: dbNum(d, 2) as number }).eq('id', ws.org.id).select('id');
  if (error || !data?.length) return { ok: false, error: 'Only owners and managers can change the target.' };
  revalidatePath('/menu');
  return { ok: true };
}

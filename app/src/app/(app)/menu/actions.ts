'use server';

import { changedSince, CONFLICT, updatedAt } from '@/lib/concurrency';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace';
import { parseAmount } from '@/core/decimal';
import { normalizeAmount } from '@/core/quantity';
import { firstIssue } from '@/lib/forms';
import { YIELD_UNITS } from '@/core/costing';
import { keyOf } from '@/core/matching';
import { dbNum } from '@/lib/supabase/numeric';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const uuid = z.uuid();

// One part of a menu item: an ingredient or a recipe, with the amount one sale uses.
const PartSchema = z.object({
  ingredient_id: z.union([uuid, z.literal('')]).default(''),
  sub_recipe_id: z.union([uuid, z.literal('')]).default(''),
  quantity: z.string().trim().max(20).refine((s) => normalizeAmount(s) !== null, 'Each part needs an amount greater than zero, e.g. 1, 0.5 or 1/2.'),
  unit: z.enum(YIELD_UNITS, { message: 'Choose a unit for each part.' }),
  note: z.string().trim().max(200).default(''),
}).refine((l) => Boolean(l.ingredient_id) !== Boolean(l.sub_recipe_id), 'Choose an ingredient or recipe for each part.')
  .refine((l) => !(l.ingredient_id && l.unit === 'portion'), '“Portions” is only for recipes, not ingredients.');

const MenuSchema = z.object({
  name: z.string().trim().min(1, 'Name the menu item.').max(160),
  price: z.string().trim().max(12).refine((s) => s === '' || (parseAmount(s.replace(/^\$/, ''))?.greaterThanOrEqualTo(0) ?? false), 'Enter a price like 12.50.'),
  category: z.string().trim().max(60).default(''),
  active: z.boolean().default(true),
  sales_category: z.enum(['food', 'alcohol']).default('food'),
  parts: z.array(PartSchema).max(100),
});
export type MenuInput = z.input<typeof MenuSchema>;

export async function saveMenuItem(id: string | null, input: MenuInput, loadedAt?: string | null): Promise<Result<{ id: string; updatedAt?: string | null }>> {
  const ws = await requireWorkspace();
  if (id !== null && !uuid.safeParse(id).success) return { ok: false, error: 'Menu item not found.' };
  const p = MenuSchema.safeParse(input);
  if (!p.success) return { ok: false, error: firstIssue(p.error, 'Check the values.', { parts: 'Part' }) };
  const v = p.data;
  const price = v.price ? parseAmount(v.price.replace(/^\$/, '')) : null;
  const supabase = await createClient();
  if (id && await changedSince(supabase as never, 'menu_items', id, loadedAt)) return { ok: false, error: CONFLICT };
  const { data, error } = await supabase.rpc('save_menu_item', {
    p_org: ws.org.id,
    p_item: id as unknown as string,
    p_header: { name: v.name, name_key: keyOf(v.name) || v.name.toLowerCase(), price: price ? String(dbNum(price, 2)) : '', category: v.category, active: v.active },
    p_lines: v.parts.map((l) => ({ ingredient_id: l.ingredient_id, sub_recipe_id: l.sub_recipe_id, quantity: normalizeAmount(l.quantity), unit: l.unit, note: l.note })),
  });
  if (error || !data) {
    if (error?.code === '23505') return { ok: false, error: 'A menu item with that name already exists.' };
    if (error?.code === '42501') return { ok: false, error: 'You don’t have permission to edit the menu.' };
    console.error('save_menu_item failed', error?.code, error?.message);
    return { ok: false, error: 'Could not save the menu item. Please check the parts and try again.' };
  }
  // What its sales count as (bar drinks are costed but kept out of food cost %).
  await supabase.from('menu_items').update({ sales_category: v.sales_category }).eq('id', data);
  revalidatePath('/menu');
  revalidatePath('/pnl');
  return { ok: true, id: data, updatedAt: await updatedAt(supabase as never, 'menu_items', data) };
}

export async function deleteMenuItem(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Menu item not found.' };
  const ws = await requireWorkspace();
  if (!['owner', 'manager'].includes(ws.org.role)) return { ok: false, error: 'Only owners and managers can delete menu items. Untick “On the menu now” to take it off the menu.' };
  const supabase = await createClient();
  // The menu item and its hidden parts list go together, all or nothing.
  const { error } = await supabase.rpc('delete_menu_item', { p_item: id });
  if (error) {
    if (error.code !== 'P0002') console.error('delete menu item failed', error.code, error.message);
    return { ok: false, error: error.code === 'P0002' ? 'This menu item was already removed. Reload the page.' : 'Could not delete the menu item.' };
  }
  revalidatePath('/equipment');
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

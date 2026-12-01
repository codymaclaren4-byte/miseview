'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAll } from '@/lib/supabase/paging';
import { requireWorkspace } from '@/lib/workspace';
import { ingredientDependents } from '@/lib/costing/dependents';
import { CATEGORY_IDS } from '@/core/categories';
import { parseAmount } from '@/core/decimal';
import { convert } from '@/core/units';
import { dbNum } from '@/lib/supabase/numeric';
import { keyOf } from '@/core/matching';
import { itemKey, lineCostPerBase, refreshIngredientPrices } from '@/lib/ingredients/link';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const uuid = z.uuid();

const IngredientInput = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(120),
  category: z.enum(CATEGORY_IDS),
  dimension: z.enum(['mass', 'volume', 'count']),
  density: z.string().trim().max(20).optional().default(''),
  yield_pct: z.string().trim().max(10).optional().default('100'),
  not_food: z.boolean().optional().default(false),
  notes: z.string().trim().max(500).optional().default(''),
  each_weight: z.string().trim().max(20).optional().default(''),       // weight of one piece (optional)
  each_unit: z.enum(['g', 'oz', 'lb', 'kg']).optional().default('oz'),
});
export type IngredientInputT = z.input<typeof IngredientInput>;

function parseIngredient(input: IngredientInputT) {
  const p = IngredientInput.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the values.' } as const;
  const density = p.data.density ? parseAmount(p.data.density) : null;
  if (p.data.density && (!density || !density.greaterThan(0) || density.greaterThan(30))) return { error: 'Density should be grams per millilitre, e.g. 0.92 for oil or 1.42 for honey.' } as const;
  const yieldPct = parseAmount(p.data.yield_pct || '100');
  if (!yieldPct || !yieldPct.greaterThan(0) || yieldPct.greaterThan(100)) return { error: 'Usable yield must be between 1 and 100%.' } as const;
  const eachQty = p.data.each_weight ? parseAmount(p.data.each_weight) : null;
  if (p.data.each_weight && (!eachQty || !eachQty.greaterThan(0))) return { error: 'Weight of one piece must be a number, e.g. 8 (oz) for an onion.' } as const;
  const eachG = eachQty ? convert(eachQty, p.data.each_unit, 'g') : null;
  if (eachG && eachG.greaterThan(25000)) return { error: 'Weight of one piece looks too large. Enter the weight of a single piece.' } as const;
  return {
    value: {
      name: p.data.name, name_key: keyOf(p.data.name) || p.data.name.toLowerCase(), category: p.data.category, dimension: p.data.dimension,
      density_g_per_ml: dbNum(density, 6), yield_pct: dbNum(yieldPct, 2) as number, not_food: p.data.not_food, notes: p.data.notes || null,
      each_weight_g: dbNum(eachG, 4),
    },
  } as const;
}

async function insertIngredient(input: IngredientInputT): Promise<Result<{ id: string }>> {
  const ws = await requireWorkspace();
  const p = parseIngredient(input);
  if ('error' in p) return { ok: false, error: p.error! };
  const supabase = await createClient();
  const { data, error } = await supabase.from('ingredients').insert({ org_id: ws.org.id, ...p.value }).select('id').single();
  if (error) return { ok: false, error: error.code === '23505' ? 'An ingredient with that name already exists.' : error.code === '42501' ? 'You don’t have permission to edit ingredients.' : 'Could not save the ingredient.' };
  return { ok: true, id: data.id };
}

export async function createIngredient(input: IngredientInputT): Promise<Result<{ id: string }>> {
  const r = await insertIngredient(input);
  if (r.ok) revalidatePath('/ingredients');
  return r;
}

export async function updateIngredient(id: string, input: IngredientInputT): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Ingredient not found.' };
  const p = parseIngredient(input);
  if ('error' in p) return { ok: false, error: p.error! };
  const supabase = await createClient();
  const { data: before } = await supabase.from('ingredients').select('dimension, density_g_per_ml, each_weight_g').eq('id', id).maybeSingle();
  if (!before) return { ok: false, error: 'Ingredient not found.' };
  const { error } = await supabase.from('ingredients').update(p.value).eq('id', id);
  if (error) return { ok: false, error: error.code === '23505' ? 'An ingredient with that name already exists.' : 'Could not save the ingredient.' };
  const same = (a: unknown, b: unknown) => (parseAmount(a)?.toString() ?? '') === (parseAmount(b)?.toString() ?? '');
  if (before.dimension !== p.value.dimension || !same(before.density_g_per_ml, p.value.density_g_per_ml) || !same(before.each_weight_g, p.value.each_weight_g)) {
    await refreshIngredientPrices(id); // prices per base unit depend on how it's measured
  }
  revalidatePath(`/ingredients/${id}`);
  revalidatePath('/ingredients');
  return { ok: true };
}

export async function deleteIngredient(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Ingredient not found.' };
  const ws = await requireWorkspace();
  if (!['owner', 'manager'].includes(ws.org.role)) return { ok: false, error: 'Only owners and managers can delete ingredients.' };
  const supabase = await createClient();
  // Deleting would silently drop marinades, weekly usage and fryer oil costs, so say what still uses it.
  const deps = await ingredientDependents(supabase, id);
  if (deps.length) return { ok: false, error: `This ingredient is still used. Remove it from these first. ${deps.join('. ')}.` };
  const { data, error } = await supabase.from('ingredients').delete().eq('id', id).select('id');
  if (error?.code === '23503') return { ok: false, error: 'This ingredient is used in a recipe. Remove it from those recipes first.' };
  if (error || !data?.length) return { ok: false, error: 'Could not delete the ingredient.' };
  revalidatePath('/ingredients');
  redirect('/ingredients?notice=deleted');
}

/**
 * Link purchased invoice lines to an ingredient, remember the match for this supplier item,
 * and apply it to other unlinked lines of the same item. Access is checked with the user's
 * own client (row-level security) before the server writes.
 */
export async function linkPurchases(lineIds: string[], ingredientId: string): Promise<Result<{ linked: number }>> {
  if (!lineIds.length || lineIds.length > 500 || !lineIds.every((id) => uuid.safeParse(id).success) || !uuid.safeParse(ingredientId).success) {
    return { ok: false, error: 'Nothing to link.' };
  }
  const user = await getUserClaims();
  const supabase = await createClient();
  const [{ data: ing }, { data: lines }] = await Promise.all([
    supabase.from('ingredients').select('id, org_id, dimension, density_g_per_ml, each_weight_g').eq('id', ingredientId).maybeSingle(),
    supabase.from('invoice_lines')
      .select('id, org_id, kind, description, item_code, quantity, unit_price, line_total, pack_count, pack_size, pack_unit, quantity_unit, catch_weight, confidence, ingredient_id, invoices(supplier_id, supplier_name)')
      .in('id', lineIds),
  ]);
  if (!ing || !lines?.length || lines.some((l) => l.org_id !== ing.org_id)) return { ok: false, error: 'You can’t link these items.' };

  const db = adminClient();
  const keys = new Set<string>();
  for (const l of lines) {
    const inv = l.invoices as unknown as { supplier_id: string | null; supplier_name: string | null };
    keys.add(itemKey({ id: inv?.supplier_id ?? null, name: inv?.supplier_name ?? null }, l));
  }
  for (const k of keys) {
    await db.from('supplier_items').upsert({ org_id: ing.org_id, item_key: k, ingredient_id: ing.id, created_by: user?.id ?? null }, { onConflict: 'org_id,item_key' });
  }
  // Every unlinked product line in this org with one of these supplier item keys.
  const candidates = await fetchAll((a, b) => db.from('invoice_lines')
    .select('id, kind, description, item_code, quantity, unit_price, line_total, pack_count, pack_size, pack_unit, quantity_unit, catch_weight, confidence, ingredient_id, invoices!inner(supplier_id, supplier_name, org_id)')
    .eq('org_id', ing.org_id).eq('kind', 'product').is('ingredient_id', null).order('id').range(a, b));
  const targets = new Set(lineIds);
  for (const c of candidates) {
    const inv = c.invoices as unknown as { supplier_id: string | null; supplier_name: string | null };
    if (keys.has(itemKey({ id: inv.supplier_id, name: inv.supplier_name }, c))) targets.add(c.id);
  }
  const all = [...candidates, ...lines].filter((l, i, arr) => targets.has(l.id) && arr.findIndex((x) => x.id === l.id) === i);
  for (const l of all) {
    await db.from('invoice_lines').update({
      ingredient_id: ing.id, match_source: 'user', cost_per_base: lineCostPerBase(l, ing) as unknown as number | null,
    }).eq('id', l.id);
  }
  // These server writes change prices (also on approved invoices): record who did it.
  if (all.length) await db.from('audit_log').insert({ org_id: ing.org_id, actor_id: user?.id ?? null, action: 'link_purchases', entity_type: 'ingredients', entity_id: ing.id, details: { lines: all.length } });
  revalidatePath('/ingredients');
  revalidatePath('/ingredients/match');
  revalidatePath(`/ingredients/${ing.id}`);
  return { ok: true, linked: all.length };
}

export async function createAndLink(lineIds: string[], input: IngredientInputT): Promise<Result<{ id: string; linked: number }>> {
  const created = await insertIngredient(input);
  if (!created.ok) return created;
  const linked = await linkPurchases(lineIds, created.id);
  if (!linked.ok) return linked;
  return { ok: true, id: created.id, linked: linked.linked };
}

export async function unlinkLine(lineId: string): Promise<Result> {
  if (!uuid.safeParse(lineId).success) return { ok: false, error: 'Line not found.' };
  const supabase = await createClient();
  const { data: line } = await supabase.from('invoice_lines')
    .select('id, org_id, ingredient_id, description, item_code, invoices(supplier_id, supplier_name)').eq('id', lineId).maybeSingle();
  if (!line) return { ok: false, error: 'Line not found.' };
  const db = adminClient();
  await db.from('invoice_lines').update({ ingredient_id: null, cost_per_base: null, match_source: null }).eq('id', lineId);
  const { data: { user } } = await supabase.auth.getUser();
  await db.from('audit_log').insert({ org_id: line.org_id, actor_id: user?.id ?? null, action: 'unlink_purchase', entity_type: 'invoice_lines', entity_id: lineId, details: { ingredient_id: line.ingredient_id } });
  // Forget the remembered match so future invoices don't repeat it.
  const inv = line.invoices as unknown as { supplier_id: string | null; supplier_name: string | null } | null;
  if (line.ingredient_id) {
    await db.from('supplier_items').delete().eq('org_id', line.org_id)
      .eq('item_key', itemKey({ id: inv?.supplier_id ?? null, name: inv?.supplier_name ?? null }, line)).eq('ingredient_id', line.ingredient_id);
  }
  if (line.ingredient_id) revalidatePath(`/ingredients/${line.ingredient_id}`);
  revalidatePath('/ingredients/match');
  return { ok: true };
}

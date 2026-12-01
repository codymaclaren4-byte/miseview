'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace';
import { parseAmount } from '@/core/decimal';
import { RECIPE_UNITS } from '@/core/costing';
import { OIL_TYPES, type OilType } from '@/core/fryer';
import { dbNum } from '@/lib/supabase/numeric';
import { refreshIngredientPrices } from '@/lib/ingredients/link';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const uuid = z.uuid();
const positive = (msg: string) => z.string().trim().max(20).refine((s) => parseAmount(s)?.greaterThan(0) ?? false, msg);
const num = (s: string, places: number) => dbNum(parseAmount(s), places) as number;
const KITCHEN = ['owner', 'manager', 'chef'];

function refresh() { revalidatePath('/equipment'); revalidatePath('/menu'); revalidatePath('/pnl'); revalidatePath('/setup'); }
function dbError(error: { code?: string; message?: string } | null, what: string) {
  if (error?.code === '42501') return 'You don’t have permission to change equipment.';
  console.error(`${what} failed`, error?.code, error?.message);
  return 'Could not save. Please try again.';
}

const FryerSchema = z.object({
  name: z.string().trim().min(1, 'Name the fryer, e.g. Fryer 1.').max(80),
  location_id: uuid,
  capacity_qty: positive('Enter how much oil the fryer holds, e.g. 35.'),
  capacity_unit: z.enum(['lb', 'kg', 'oz', 'g', 'qt', 'gal', 'l', 'ml']),
  oil_ingredient_id: z.union([uuid, z.literal('')]),
  oil_type: z.enum(Object.keys(OIL_TYPES) as [OilType, ...OilType[]]),
  tracking: z.enum(['schedule', 'log']),
  change_every_days: z.string().trim().max(10).default(''),
  items: z.array(z.object({
    menu_item_id: uuid,
    fried_qty: positive('Enter how much of each item goes in the fryer, e.g. 6.'),
    fried_unit: z.enum(['oz', 'lb', 'g', 'kg']),
  })).max(100),
}).refine((f) => f.tracking === 'log' || (parseAmount(f.change_every_days)?.greaterThan(0) ?? false), { message: 'Enter how often the oil is changed, e.g. every 4 days.' })
  .refine((f) => new Set(f.items.map((i) => i.menu_item_id)).size === f.items.length, { message: 'Each menu item can be listed once per fryer.' });
export type FryerInput = z.input<typeof FryerSchema>;

export async function saveFryer(id: string | null, input: FryerInput): Promise<Result<{ id: string }>> {
  const ws = await requireWorkspace();
  if (!KITCHEN.includes(ws.org.role)) return { ok: false, error: 'Only owners, managers and chefs can set up equipment.' };
  if (id !== null && !uuid.safeParse(id).success) return { ok: false, error: 'Fryer not found.' };
  const p = FryerSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the values.' };
  const v = p.data;
  const row = {
    kind: 'fryer', name: v.name, location_id: v.location_id,
    capacity_qty: num(v.capacity_qty, 3), capacity_unit: v.capacity_unit,
    oil_ingredient_id: v.oil_ingredient_id || null, oil_type: v.oil_type, oil_density: Number(OIL_TYPES[v.oil_type].density),
    tracking: v.tracking, change_every_days: v.tracking === 'schedule' ? num(v.change_every_days, 2) : null,
  };
  const supabase = await createClient();
  const { data, error } = id
    ? await supabase.from('equipment').update(row).eq('id', id).eq('kind', 'fryer').select('id').single()
    : await supabase.from('equipment').insert({ org_id: ws.org.id, ...row }).select('id').single();
  if (error || !data) return { ok: false, error: dbError(error, 'save fryer') };
  // The oil's weight per volume follows its type (canola 0.915 g/ml...). If the oil ingredient has no density yet,
  // set it, then re-price its purchases so jugs sold by the pound and fryers sized in quarts both convert.
  if (v.oil_ingredient_id) {
    const { data: oilIng } = await supabase.from('ingredients').select('density_g_per_ml').eq('id', v.oil_ingredient_id).maybeSingle();
    if (oilIng && oilIng.density_g_per_ml === null) {
      const { error: dErr } = await supabase.from('ingredients').update({ density_g_per_ml: Number(OIL_TYPES[v.oil_type].density) }).eq('id', v.oil_ingredient_id);
      if (!dErr) await refreshIngredientPrices(v.oil_ingredient_id);
    }
  }
  // Replace what's fried in it.
  const { error: delErr } = await supabase.from('equipment_menu_items').delete().eq('equipment_id', data.id);
  if (delErr) return { ok: false, error: dbError(delErr, 'clear fried items') };
  if (v.items.length) {
    const { error: insErr } = await supabase.from('equipment_menu_items').insert(v.items.map((i) => ({
      org_id: ws.org.id, equipment_id: data.id, menu_item_id: i.menu_item_id, fried_qty: num(i.fried_qty, 3), fried_unit: i.fried_unit,
    })));
    if (insErr) return { ok: false, error: dbError(insErr, 'save fried items') };
  }
  refresh();
  return { ok: true, id: data.id };
}

const OtherSchema = z.object({
  kind: z.enum(['griddle', 'grill', 'smoker', 'soda', 'oven', 'other']),
  name: z.string().trim().min(1, 'Name it, e.g. Flat-top.').max(80),
  location_id: uuid,
  usage: z.array(z.object({
    ingredient_id: uuid,
    quantity: positive('Enter how much it uses each week, e.g. 2.'),
    unit: z.enum(RECIPE_UNITS),
  })).max(30),
});
export type OtherInput = z.input<typeof OtherSchema>;

/** Other equipment and what it uses up each week (butter on the flat-top, syrup in the soda gun). */
export async function saveEquipment(id: string | null, input: OtherInput): Promise<Result<{ id: string }>> {
  const ws = await requireWorkspace();
  if (!KITCHEN.includes(ws.org.role)) return { ok: false, error: 'Only owners, managers and chefs can set up equipment.' };
  if (id !== null && !uuid.safeParse(id).success) return { ok: false, error: 'Equipment not found.' };
  const p = OtherSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the values.' };
  const v = p.data;
  const supabase = await createClient();
  const row = { kind: v.kind, name: v.name, location_id: v.location_id };
  const { data, error } = id
    ? await supabase.from('equipment').update(row).eq('id', id).neq('kind', 'fryer').select('id').single()
    : await supabase.from('equipment').insert({ org_id: ws.org.id, ...row }).select('id').single();
  if (error || !data) return { ok: false, error: dbError(error, 'save equipment') };
  const { error: delErr } = await supabase.from('ongoing_usage').delete().eq('equipment_id', data.id);
  if (delErr) return { ok: false, error: dbError(delErr, 'clear usage') };
  if (v.usage.length) {
    const { error: insErr } = await supabase.from('ongoing_usage').insert(v.usage.map((u) => ({
      org_id: ws.org.id, ingredient_id: u.ingredient_id, quantity: num(u.quantity, 4), unit: u.unit, equipment_id: data.id, note: `Used by ${v.name}`.slice(0, 200),
    })));
    if (insErr) return { ok: false, error: dbError(insErr, 'save usage') };
  }
  refresh();
  return { ok: true, id: data.id };
}

export async function deleteEquipment(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Not found.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('equipment').delete().eq('id', id).select('id');
  if (error || !data?.length) return { ok: false, error: 'Only owners, managers and chefs can remove equipment.' };
  refresh();
  return { ok: true };
}

/** "Oil changed" — anyone with a login at the restaurant can log it. */
export async function logOilChange(equipmentId: string): Promise<Result<{ at: string }>> {
  const ws = await requireWorkspace();
  if (!uuid.safeParse(equipmentId).success) return { ok: false, error: 'Fryer not found.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('oil_changes').insert({ org_id: ws.org.id, equipment_id: equipmentId }).select('changed_at').single();
  if (error || !data) { console.error('log oil change failed', error?.code, error?.message); return { ok: false, error: 'Could not log the oil change. Please try again.' }; }
  refresh();
  return { ok: true, at: data.changed_at };
}

export async function removeOilChange(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Not found.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('oil_changes').delete().eq('id', id).select('id');
  if (error || !data?.length) return { ok: false, error: 'Only owners, managers and chefs can remove a logged change.' };
  refresh();
  return { ok: true };
}

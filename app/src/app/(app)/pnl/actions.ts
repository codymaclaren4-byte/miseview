'use server';

import { revalidatePath } from 'next/cache';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace';
import { z } from 'zod';
import { localToday, recalculateWeek } from '@/lib/pnl/freeze';
import { parseAmount } from '@/core/decimal';
import { addDays } from '@/core/costing';
import { dbNum } from '@/lib/supabase/numeric';

export async function recalculate(weekStart: string, locationId: string | null): Promise<{ ok: boolean; error?: string }> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') return { ok: false, error: 'Only owners and managers can recalculate.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) return { ok: false, error: 'Invalid week.' };
  const supabase = await createClient();
  if (locationId) {
    const { data } = await supabase.from('locations').select('id').eq('id', locationId).eq('org_id', ws.org.id).maybeSingle();
    if (!data) return { ok: false, error: 'Invalid location.' };
  }
  const user = await getUserClaims();
  await recalculateWeek(supabase, ws.org.id, weekStart, locationId, user?.id ?? null);
  revalidatePath('/pnl');
  return { ok: true };
}

const CountSchema = z.object({
  location_id: z.uuid({ message: 'Choose the location you counted.' }),
  count_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date you counted.'),
  food_value: z.string().trim().max(20),
  note: z.string().trim().max(200).default(''),
});
export type CountInput = z.input<typeof CountSchema>;

/** Food inventory value on a date (shelf count × cost). One count per location per day; saving again replaces it. */
export async function saveInventoryCount(input: CountInput): Promise<{ ok: boolean; error?: string }> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') return { ok: false, error: 'Only owners and managers can enter inventory counts.' };
  const p = CountSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the values.' };
  const v = p.data;
  const value = parseAmount(v.food_value.replace(/^\$/, ''));
  if (!value || value.isNegative() || value.greaterThan('9999999999')) return { ok: false, error: 'Enter the food inventory value in dollars, e.g. 4250.00.' };
  const supabase = await createClient();
  const { data: org } = await supabase.from('organizations').select('timezone').eq('id', ws.org.id).single();
  if (v.count_date > addDays(localToday(org?.timezone), 1)) return { ok: false, error: 'That date is in the future.' };
  const { data: loc } = await supabase.from('locations').select('id').eq('id', v.location_id).eq('org_id', ws.org.id).maybeSingle();
  if (!loc) return { ok: false, error: 'Choose the location you counted.' };
  const row = { food_value: dbNum(value, 2) as number, note: v.note || null };
  const { data: existing } = await supabase.from('inventory_counts').select('id').eq('location_id', v.location_id).eq('count_date', v.count_date).maybeSingle();
  const { error } = existing
    ? await supabase.from('inventory_counts').update(row).eq('id', existing.id)
    : await supabase.from('inventory_counts').insert({ org_id: ws.org.id, location_id: v.location_id, count_date: v.count_date, ...row });
  if (error) { console.error('save count failed', error.code, error.message); return { ok: false, error: 'Could not save the count. Please try again.' }; }
  revalidatePath('/pnl');
  return { ok: true };
}

export async function deleteInventoryCount(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!z.uuid().safeParse(id).success) return { ok: false, error: 'Not found.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('inventory_counts').delete().eq('id', id).select('id');
  if (error || !data?.length) return { ok: false, error: 'Only owners and managers can remove a count.' };
  revalidatePath('/pnl');
  return { ok: true };
}

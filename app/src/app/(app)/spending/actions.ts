'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace';
import { localToday } from '@/lib/pnl/freeze';

type Result = { ok: true } | { ok: false; error: string };

const DateSchema = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);

/** The restaurant's opening date (blank clears it). Owners and managers only, enforced by RLS on organizations. */
export async function setOpenedOn(value: string): Promise<Result> {
  const ws = await requireWorkspace();
  const parsed = DateSchema.safeParse(value.trim());
  if (!parsed.success) return { ok: false, error: 'Enter a date, e.g. 2023-05-14.' };
  const date = parsed.data || null;
  const supabase = await createClient();
  if (date) {
    const { data: org } = await supabase.from('organizations').select('timezone').eq('id', ws.org.id).single();
    const t = Date.parse(`${date}T12:00:00Z`);
    if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== date || date < '1900-01-01') return { ok: false, error: 'Enter a real date.' };
    if (date > localToday(org?.timezone)) return { ok: false, error: 'The opening date can’t be in the future.' };
  }
  const { data, error } = await supabase.from('organizations').update({ opened_on: date }).eq('id', ws.org.id).select('id');
  if (error || !data?.length) return { ok: false, error: 'Only owners and managers can change the opening date.' };
  revalidatePath('/spending');
  return { ok: true };
}

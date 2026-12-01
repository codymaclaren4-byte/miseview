'use server';

import { revalidatePath } from 'next/cache';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace';
import { recalculateWeek } from '@/lib/pnl/freeze';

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

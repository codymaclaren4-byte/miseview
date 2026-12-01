import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { adminClient } from '@/lib/supabase/admin';
import { addDays, weekStart as weekStartOf } from '@/core/costing';
import { computeWeekData, latestDataChange, type WeekData } from './week';

export type WeekView = { data: WeekData; frozen: boolean; frozenAt: string | null; newerData: boolean };

/**
 * Returns the P&L for a week. Weeks that have ended and have sales are frozen on first view:
 * computed once with that week's prices and stored. Later changes to prices or recipes never
 * alter a frozen week. The current week (or a week with no sales yet) is calculated live.
 * Caller must be an owner or manager (checked by the page).
 */
export async function getWeek(supabase: SupabaseClient<Database>, orgId: string, weekStart: string, locationId: string | null, userId: string | null): Promise<WeekView> {
  const locationKey = locationId ?? 'all';
  const { data: snap } = await supabase.from('pnl_weeks').select('data, frozen_at').eq('org_id', orgId).eq('location_key', locationKey).eq('week_start', weekStart).maybeSingle();
  if (snap) {
    const data = snap.data as unknown as WeekData;
    const changed = await latestDataChange(supabase, orgId, weekStart);
    return { data, frozen: true, frozenAt: snap.frozen_at, newerData: !!changed && changed > data.computedAt };
  }
  const data = await computeWeekData(supabase, orgId, weekStart, locationId);
  const today = new Date().toISOString().slice(0, 10);
  const ended = addDays(weekStart, 6) < today;
  if (ended && data.salesRowCount > 0) {
    await adminClient().from('pnl_weeks').upsert({
      org_id: orgId, location_key: locationKey, week_start: weekStart, data: data as unknown as never, frozen_by: userId, frozen_at: new Date().toISOString(),
    }, { onConflict: 'org_id,location_key,week_start', ignoreDuplicates: true });
    return { data, frozen: true, frozenAt: data.computedAt, newerData: false };
  }
  return { data, frozen: false, frozenAt: null, newerData: false };
}

/** Explicit recalculation of a frozen week (logged in the audit trail). */
export async function recalculateWeek(supabase: SupabaseClient<Database>, orgId: string, weekStart: string, locationId: string | null, userId: string | null) {
  const data = await computeWeekData(supabase, orgId, weekStart, locationId);
  await adminClient().from('pnl_weeks').upsert({
    org_id: orgId, location_key: locationId ?? 'all', week_start: weekStart, data: data as unknown as never, frozen_by: userId, frozen_at: new Date().toISOString(),
  }, { onConflict: 'org_id,location_key,week_start' });
}

export function recentWeeks(count: number, weekStartsOn: number): string[] {
  const today = new Date().toISOString().slice(0, 10);
  const current = weekStartOf(today, weekStartsOn);
  return Array.from({ length: count }, (_, i) => addDays(current, -7 * i));
}

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { adminClient } from '@/lib/supabase/admin';
import { addDays, weekStart as weekStartOf } from '@/core/costing';
import { computeWeekData, latestDataChange, type WeekData } from './week';
import { readWeekData } from './read';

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
    const data = readWeekData(snap.data);
    const changed = await latestDataChange(supabase, orgId, weekStart, locationId);
    return { data, frozen: true, frozenAt: snap.frozen_at, newerData: !!changed && changed > data.computedAt };
  }
  const data = await computeWeekData(supabase, orgId, weekStart, locationId);
  // Freeze only once the week is over in the restaurant's own time zone, with a day's grace for late imports.
  const { data: org } = await supabase.from('organizations').select('timezone').eq('id', orgId).maybeSingle();
  const ended = addDays(weekStart, 7) < localToday(org?.timezone);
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
  const db = adminClient();
  await db.from('pnl_weeks').upsert({
    org_id: orgId, location_key: locationId ?? 'all', week_start: weekStart, data: data as unknown as never, frozen_by: userId, frozen_at: new Date().toISOString(),
  }, { onConflict: 'org_id,location_key,week_start' });
  // The stored weekly recap (all locations) was built from the old numbers: drop it so it's rebuilt to match.
  if (!locationId) await db.from('weekly_recaps').delete().eq('org_id', orgId).eq('week_start', weekStart);
  // Recorded with the person who asked for it (the server's write itself has no user attached).
  await db.from('audit_log').insert({ org_id: orgId, actor_id: userId, action: 'recalculate', entity_type: 'pnl_weeks', entity_id: `${weekStart}|${locationId ?? 'all'}`, details: { purchases: data.purchases, netSales: data.netSales } });
}

/** Today's date (YYYY-MM-DD) in a time zone; falls back to US Eastern for an unknown zone. */
export function localToday(timeZone?: string | null): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
}

export function recentWeeks(count: number, weekStartsOn: number, timeZone?: string | null): string[] {
  const today = localToday(timeZone);
  const current = weekStartOf(today, weekStartsOn);
  return Array.from({ length: count }, (_, i) => addDays(current, -7 * i));
}

/** Several weeks at once, a few at a time (each live week loads prices and recipes, so in a row it was slow). */
export async function getWeeks(supabase: SupabaseClient<Database>, orgId: string, weeks: string[], locationId: string | null, userId: string | null, concurrency = 4) {
  const out: { week: string; view: WeekView }[] = new Array(weeks.length);
  let next = 0;
  const worker = async () => {
    while (next < weeks.length) {
      const i = next++;
      out[i] = { week: weeks[i], view: await getWeek(supabase, orgId, weeks[i], locationId, userId) };
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, weeks.length) }, worker));
  return out;
}

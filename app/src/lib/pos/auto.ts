import 'server-only';
import { after } from 'next/server';
import { adminClient } from '@/lib/supabase/admin';
import { canSync, isDue, syncConnection } from './sync';

/**
 * Called from pages people open daily. Everything happens after the page is sent (the page never waits on it):
 * POS sales over 6 hours old (and no failure in the last 30 min) are refreshed.
 */
export async function autoSyncIfStale(orgId: string) {
  after(async () => {
    const { data: conns } = await adminClient().from('pos_connections').select('id, provider, status, last_sync_at, last_attempt_at').eq('org_id', orgId);
    const due = (conns ?? []).filter((c) => canSync(c) && isDue(c));
    for (const c of due) await syncConnection(c.id, { budgetMs: 15_000 / due.length });
  });
}

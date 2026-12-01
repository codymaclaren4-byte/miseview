import 'server-only';
import { after } from 'next/server';
import { adminClient } from '@/lib/supabase/admin';
import { canSync, isDue, syncConnection } from './sync';

/** Called from pages people open daily: POS sales over 6 hours old (and no failure in the last 30 min) are refreshed after the page is sent. */
export async function autoSyncIfStale(orgId: string) {
  const { data: conns } = await adminClient().from('pos_connections').select('id, provider, status, last_sync_at, last_attempt_at').eq('org_id', orgId);
  const due = (conns ?? []).filter((c) => canSync(c) && isDue(c));
  if (!due.length) return;
  after(async () => { for (const c of due) await syncConnection(c.id, { budgetMs: 15_000 / due.length }); });
}

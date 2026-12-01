import 'server-only';
import { after } from 'next/server';
import { adminClient } from '@/lib/supabase/admin';
import { squareConfig } from './square';
import { isStale, syncOrg } from './sync';

/** Called from pages people open daily: if Square sales are over 6 hours old, refresh them after the page is sent. */
export async function autoSyncIfStale(orgId: string) {
  if (!squareConfig()) return;
  const { data: c } = await adminClient().from('pos_connections').select('status, last_sync_at').eq('org_id', orgId).eq('provider', 'square').maybeSingle();
  if (!c || c.status !== 'active' || !isStale(c.last_sync_at)) return;
  after(async () => { await syncOrg(orgId); });
}

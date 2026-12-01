import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { adminClient } from '@/lib/supabase/admin';
import { isDue, syncOrg } from '@/lib/pos/sync';
import { squareConfig } from '@/lib/pos/square';

// Scheduled job (netlify/functions/pos-sync.mts calls this hourly): keeps POS sales current even when nobody opens
// MiseView. Protected by CRON_SECRET. Works through due connections, oldest first, within ~22 seconds.
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET ?? '';
  const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (secret.length < 32 || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  if (!squareConfig()) return NextResponse.json({ synced: 0, note: 'square not configured' });
  const deadline = Date.now() + 22_000;
  const { data: conns } = await adminClient().from('pos_connections').select('org_id, last_sync_at, last_attempt_at')
    .eq('status', 'active').order('last_sync_at', { ascending: true, nullsFirst: true }).limit(200);
  let synced = 0, failed = 0;
  for (const c of conns ?? []) {
    if (Date.now() > deadline - 3_000) break;
    if (!isDue(c)) continue;
    if (deadline - Date.now() < 8_000) break;
    const r = await syncOrg(c.org_id, { budgetMs: deadline - Date.now() });
    if (r.ok) synced++; else failed++;
  }
  return NextResponse.json({ synced, failed });
}

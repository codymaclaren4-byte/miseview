import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { adminClient } from '@/lib/supabase/admin';
import { canSync, isDue, syncConnection } from '@/lib/pos/sync';

// Scheduled job (netlify/functions/pos-sync.mts calls this hourly): keeps POS sales current even when nobody opens
// MiseView. Protected by CRON_SECRET. Works through due connections, oldest first, within ~22 seconds.
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET ?? '';
  const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (secret.length < 32 || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const deadline = Date.now() + 22_000;
  const { data: conns } = await adminClient().from('pos_connections').select('id, provider, status, last_sync_at, last_attempt_at')
    // Least recently worked on first (every run touches updated_at), so one slow restaurant can't hold the front.
    .eq('status', 'active').order('updated_at', { ascending: true }).limit(200);
  let synced = 0, failed = 0;
  for (const c of conns ?? []) {
    if (Date.now() > deadline - 3_000) break;
    if (!canSync(c) || !isDue(c)) continue;
    if (deadline - Date.now() < 8_000) break;
    const r = await syncConnection(c.id, { budgetMs: Math.min(9_000, deadline - Date.now()) }); // a fair share each
    if (r.ok) synced++; else failed++;
  }
  return NextResponse.json({ synced, failed });
}

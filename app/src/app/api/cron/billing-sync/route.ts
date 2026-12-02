import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAll } from '@/lib/supabase/paging';
import { stripeClient, syncQuantity } from '@/lib/billing/stripe';
import { reportError } from '@/lib/errors/report';

// Scheduled job (netlify/functions/billing-sync.mts calls this daily): a safety net so Stripe always bills for the
// number of open locations, even if an update was missed when a location was added or closed. Protected by CRON_SECRET.
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET ?? '';
  const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (secret.length < 32 || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const stripe = stripeClient();
  if (!stripe) return NextResponse.json({ checked: 0, note: 'billing not configured' });
  const deadline = Date.now() + 22_000;
  const db = adminClient();
  const [subs, locs] = await Promise.all([
    fetchAll((a, b) => db.from('subscriptions').select('org_id, quantity').not('stripe_subscription_id', 'is', null)
      .in('status', ['active', 'trialing', 'past_due']).order('org_id').range(a, b)),
    fetchAll((a, b) => db.from('locations').select('id, org_id').eq('active', true).order('id').range(a, b)),
  ]);
  const open = new Map<string, number>();
  for (const l of locs) open.set(l.org_id, (open.get(l.org_id) ?? 0) + 1);
  const off = subs.filter((s) => s.quantity !== Math.max(1, open.get(s.org_id) ?? 1));
  let fixed = 0;
  for (const s of off) {
    if (Date.now() > deadline) break;
    try { await syncQuantity(stripe, s.org_id); fixed++; } catch (e) { await reportError('cron', 'billing-sync', e); }
  }
  return NextResponse.json({ checked: subs.length, mismatched: off.length, fixed });
}

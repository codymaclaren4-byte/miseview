import { NextResponse, type NextRequest } from 'next/server';
import type Stripe from 'stripe';
import { adminClient } from '@/lib/supabase/admin';
import { stripeClient, syncSubscription } from '@/lib/billing/stripe';
import { reportError } from '@/lib/errors/report';

// Stripe → MiseView: subscription and payment updates. Every request must carry Stripe's signature
// (STRIPE_WEBHOOK_SECRET). Handling is idempotent: each event re-reads the subscription's current state from Stripe,
// so a repeat (Stripe retries, or a run cut off part-way) is simply processed again. stripe_events keeps a record.
export const dynamic = 'force-dynamic';

const SUB_EVENTS = new Set(['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'customer.subscription.paused', 'customer.subscription.resumed', 'customer.subscription.trial_will_end']);

export async function POST(request: NextRequest) {
  const stripe = stripeClient();
  const secret = process.env.STRIPE_WEBHOOK_SECRET ?? '';
  if (!stripe || !secret.startsWith('whsec_')) return NextResponse.json({ error: 'billing not configured' }, { status: 503 });
  const body = await request.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, request.headers.get('stripe-signature') ?? '', secret);
  } catch {
    return NextResponse.json({ error: 'bad signature' }, { status: 400 });
  }
  const db = adminClient();
  const { error: logErr } = await db.from('stripe_events').upsert({ id: event.id, type: event.type }, { onConflict: 'id', ignoreDuplicates: true });
  if (logErr) await reportError('stripe-webhook', 'event-log', logErr); // a log failure never blocks billing updates

  try {
    const obj = event.data.object as { id?: string; subscription?: string | { id: string } | null; parent?: { subscription_details?: { subscription?: string | { id: string } | null } | null } | null; last_finalization_error?: unknown };
    const subId = (v: unknown) => (typeof v === 'string' ? v : v && typeof v === 'object' && 'id' in v ? String((v as { id: string }).id) : null);
    if (SUB_EVENTS.has(event.type) && obj.id) {
      await syncSubscription(stripe, obj.id);
    } else if (event.type === 'checkout.session.completed') {
      const id = subId(obj.subscription);
      if (id) await syncSubscription(stripe, id);
    } else if (event.type === 'invoice.payment_failed' || event.type === 'invoice.paid') {
      const id = subId(obj.parent?.subscription_details?.subscription) ?? subId(obj.subscription);
      if (id) {
        const orgId = await syncSubscription(stripe, id);
        if (orgId && event.type === 'invoice.payment_failed') {
          await db.from('subscriptions').update({ last_payment_error: 'The last payment didn’t go through. Please update the card in Manage billing.' }).eq('org_id', orgId);
        }
      }
    }
    return NextResponse.json({ received: true });
  } catch (e) {
    // Stripe retries later (500); the retry is processed again.
    console.error('stripe webhook failed', event.type, e instanceof Error ? e.message : '');
    await reportError('stripe-webhook', event.type, e);
    return NextResponse.json({ error: 'try again' }, { status: 500 });
  }
}

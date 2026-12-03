'use server';

import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { adminClient } from '@/lib/supabase/admin';
import { publicEnv } from '@/lib/env';
import { AlreadySubscribedError, checkoutUrl, stripeClient, type Interval } from '@/lib/billing/stripe';
import { auditPos as audit } from '@/lib/pos/audit';

type Result = { ok: false; error: string } | undefined;

/** Owner only: open Stripe Checkout to subscribe, monthly or annual. */
export async function startCheckout(interval: Interval = 'month', renewalConsent = false): Promise<Result> {
  if (interval !== 'month' && interval !== 'year') return { ok: false, error: 'Choose monthly or annual.' };
  if (renewalConsent !== true) return { ok: false, error: 'Please confirm you understand the subscription renews automatically.' };
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner') return { ok: false, error: 'Only the owner can set up billing.' };
  const stripe = stripeClient();
  if (!stripe) return { ok: false, error: 'Billing isn’t set up on this MiseView server yet.' };
  const { data: sub } = await adminClient().from('subscriptions').select('status, stripe_subscription_id').eq('org_id', ws.org.id).single();
  if (sub?.stripe_subscription_id && ['active', 'trialing', 'past_due', 'unpaid', 'paused'].includes(sub.status)) {
    return { ok: false, error: 'You already have a subscription. Use Manage billing to change it.' };
  }
  // A checkout whose first payment never finished leaves an 'incomplete' subscription for ~a day: cancel it so a
  // new checkout can't end up with two subscriptions.
  if (sub?.stripe_subscription_id && sub.status === 'incomplete') {
    try { await stripe.subscriptions.cancel(sub.stripe_subscription_id); } catch { /* already gone */ }
  }
  let url: string;
  try { url = await checkoutUrl(stripe, ws.org, { id: ws.user.id, email: ws.user.email }, interval); } catch (e) {
    if (e instanceof AlreadySubscribedError) return { ok: false, error: 'You’re already subscribed (it can take a moment to show here). Refresh this page, or use Manage billing to change it.' };
    console.error('checkout failed', e instanceof Error ? e.message : '');
    return { ok: false, error: 'Couldn’t open checkout. Please try again.' };
  }
  await adminClient().from('subscriptions').update({ renewal_consent_at: new Date().toISOString() }).eq('org_id', ws.org.id);
  await audit(ws.org.id, ws.user.id, 'billing.checkout_started', { interval, renewal_consent: true });
  redirect(url);
}

/** Owner only: Stripe's own page to change the card, see invoices, or cancel. */
export async function openPortal(): Promise<Result> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner') return { ok: false, error: 'Only the owner can manage billing.' };
  const stripe = stripeClient();
  if (!stripe) return { ok: false, error: 'Billing isn’t set up on this MiseView server yet.' };
  const { data: sub } = await adminClient().from('subscriptions').select('stripe_customer_id').eq('org_id', ws.org.id).single();
  if (!sub?.stripe_customer_id) return { ok: false, error: 'Subscribe first.' };
  let url: string;
  try { url = (await stripe.billingPortal.sessions.create({ customer: sub.stripe_customer_id, return_url: `${publicEnv.appUrl}/billing` })).url; } catch (e) {
    console.error('portal failed', e instanceof Error ? e.message : '');
    return { ok: false, error: 'Couldn’t open billing. In Stripe, the customer portal may need to be switched on (Settings → Billing → Customer portal).' };
  }
  redirect(url);
}

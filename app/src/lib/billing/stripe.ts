import 'server-only';
// Stripe billing: Checkout for subscribing, the Stripe customer portal for card changes / invoices / cancelling,
// and webhooks to keep public.subscriptions in step. Card details never touch MiseView.
import Stripe from 'stripe';
import { adminClient } from '@/lib/supabase/admin';
import { publicEnv } from '@/lib/env';

const LOOKUP_KEY = 'miseview_standard_monthly';
// Stripe tax category: software as a service, business use (needed for Stripe Tax / Managed Payments).
const TAX_CODE = 'txcd_10103001';

/**
 * Stripe client, or null when billing isn't set up. A LIVE key (real money) is refused unless going live was
 * explicitly approved with STRIPE_LIVE_APPROVED=yes.
 */
export function stripeClient(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY ?? '';
  if (!/^(sk|rk)_(test|live)_/.test(key)) return null;
  if (/_live_/.test(key) && process.env.STRIPE_LIVE_APPROVED !== 'yes') return null;
  return new Stripe(key, { maxNetworkRetries: 2, timeout: 20_000, appInfo: { name: 'MiseView' } });
}
export const stripeIsTest = () => /_(test)_/.test(process.env.STRIPE_SECRET_KEY ?? '');

/** The $/location/month price in Stripe, created once from public.plans (found again by lookup key, never duplicated). */
export async function planPriceId(stripe: Stripe): Promise<string> {
  const db = adminClient();
  const { data: plan } = await db.from('plans').select('code, name, price_cents_per_location, currency, billing_interval, stripe_price_id').eq('code', 'standard').single();
  if (!plan) throw new Error('plan missing');
  const fits = (p: Stripe.Price) => p.active && p.unit_amount === plan.price_cents_per_location && p.currency === plan.currency.toLowerCase() && p.recurring?.interval === plan.billing_interval;
  if (plan.stripe_price_id) {
    try {
      const p = await stripe.prices.retrieve(plan.stripe_price_id, { expand: ['product'] });
      if (fits(p) && typeof p.product === 'object' && !('deleted' in p.product && p.product.deleted) && (p.product as Stripe.Product).tax_code) return p.id;
    } catch { /* deleted or other account: find/create below */ }
  }
  const found = (await stripe.prices.list({ lookup_keys: [LOOKUP_KEY], active: true, limit: 1 })).data[0];
  const price = found && fits(found) ? found : await stripe.prices.create({
    currency: plan.currency.toLowerCase(), unit_amount: plan.price_cents_per_location, recurring: { interval: plan.billing_interval as 'month' | 'year' },
    lookup_key: LOOKUP_KEY, transfer_lookup_key: true, product_data: { name: `${plan.name} (per location)`, tax_code: TAX_CODE },
  });
  // A product made before the tax category was set gets it now.
  const productId = typeof price.product === 'string' ? price.product : price.product.id;
  const product = await stripe.products.retrieve(productId);
  if (!product.tax_code) await stripe.products.update(productId, { tax_code: TAX_CODE });
  await db.from('plans').update({ stripe_price_id: price.id }).eq('code', 'standard');
  return price.id;
}

const ts = (s: number | null | undefined) => (s ? new Date(s * 1000).toISOString() : null);

/** Copy a Stripe subscription's state onto the organization (always re-read from Stripe, so event order can't matter). */
export async function syncSubscription(stripe: Stripe, subscriptionId: string): Promise<string | null> {
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
  const db = adminClient();
  let orgId: string | null = sub.metadata?.org_id ?? null;
  if (!orgId) {
    const { data } = await db.from('subscriptions').select('org_id').eq('stripe_customer_id', customerId).maybeSingle();
    orgId = data?.org_id ?? null;
  }
  if (!orgId) { console.error('stripe sync: no organization for subscription'); return null; }
  const item = sub.items.data[0];
  const { error } = await db.from('subscriptions').update({
    status: sub.status, stripe_customer_id: customerId, stripe_subscription_id: sub.id,
    quantity: item?.quantity ?? 1, current_period_end: ts(item?.current_period_end), trial_ends_at: ts(sub.trial_end),
    cancel_at: ts(sub.cancel_at), cancel_at_period_end: sub.cancel_at_period_end,
    ...(sub.status === 'active' || sub.status === 'trialing' ? { last_payment_error: null } : {}),
  }).eq('org_id', orgId);
  if (error) throw new Error(`subscription save failed (${error.code})`);
  return orgId;
}

/** Stripe Checkout for an organization: $179 × active locations each month; the rest of a free trial stays free. */
export async function checkoutUrl(stripe: Stripe, org: { id: string; name: string }, email: string | null): Promise<string> {
  const db = adminClient();
  const [{ data: sub }, { count }] = await Promise.all([
    db.from('subscriptions').select('status, stripe_customer_id, trial_ends_at').eq('org_id', org.id).single(),
    db.from('locations').select('id', { count: 'exact', head: true }).eq('org_id', org.id).eq('active', true),
  ]);
  let customer = sub?.stripe_customer_id ?? null;
  if (!customer) {
    customer = (await stripe.customers.create({ name: org.name.slice(0, 200), ...(email ? { email } : {}), metadata: { org_id: org.id } })).id;
    await db.from('subscriptions').update({ stripe_customer_id: customer }).eq('org_id', org.id);
  }
  // Stripe needs a trial end at least 2 days away; otherwise billing starts now.
  const trialEnd = sub?.status === 'trialing' && sub.trial_ends_at ? Math.floor(new Date(sub.trial_ends_at).getTime() / 1000) : 0;
  const keepTrial = trialEnd > Math.floor(Date.now() / 1000) + 2 * 24 * 3600;
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription', customer, client_reference_id: org.id,
    line_items: [{ price: await planPriceId(stripe), quantity: Math.max(1, count ?? 1) }],
    subscription_data: { metadata: { org_id: org.id }, ...(keepTrial ? { trial_end: trialEnd } : {}) },
    allow_promotion_codes: true,
    // Founder's decision (2026-12-01): Stripe is the seller of record and handles sales tax (Managed Payments).
    managed_payments: { enabled: true },
    success_url: `${publicEnv.appUrl}/billing?checkout=done&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${publicEnv.appUrl}/billing?checkout=cancelled`,
  });
  if (!session.url) throw new Error('no checkout url');
  return session.url;
}

/** After Checkout: confirm the session belongs to this organization and record its subscription right away. */
export async function finishCheckout(stripe: Stripe, sessionId: string, orgId: string): Promise<boolean> {
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) return false;
  const s = await stripe.checkout.sessions.retrieve(sessionId);
  if (s.client_reference_id !== orgId || !s.subscription) return false;
  await syncSubscription(stripe, typeof s.subscription === 'string' ? s.subscription : s.subscription.id);
  return true;
}

/** Keep the billed number of locations equal to the active locations (prorated by Stripe). */
export async function syncQuantity(stripe: Stripe, orgId: string): Promise<void> {
  const db = adminClient();
  const [{ data: sub }, { count }] = await Promise.all([
    db.from('subscriptions').select('stripe_subscription_id, quantity, status').eq('org_id', orgId).single(),
    db.from('locations').select('id', { count: 'exact', head: true }).eq('org_id', orgId).eq('active', true),
  ]);
  const want = Math.max(1, count ?? 1);
  if (!sub?.stripe_subscription_id || sub.quantity === want || !['active', 'trialing', 'past_due'].includes(sub.status)) return;
  const s = await stripe.subscriptions.retrieve(sub.stripe_subscription_id);
  const item = s.items.data[0];
  if (!item || item.quantity === want) return;
  await stripe.subscriptions.update(s.id, { items: [{ id: item.id, quantity: want }], proration_behavior: 'create_prorations' });
  await syncSubscription(stripe, s.id);
}

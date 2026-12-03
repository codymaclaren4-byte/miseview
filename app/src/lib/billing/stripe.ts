import 'server-only';
// Stripe billing: Checkout for subscribing (monthly or annual, 14-day trial with a card), the Stripe customer portal
// for card changes / invoices / cancelling, and webhooks to keep public.subscriptions in step.
// Card details never touch MiseView. Stripe is the seller of record and handles sales tax (Managed Payments).
import Stripe from 'stripe';
import { adminClient } from '@/lib/supabase/admin';
import { publicEnv } from '@/lib/env';

// Stripe tax category: software as a service, business use (needed for Managed Payments / Stripe Tax).
const TAX_CODE = 'txcd_10103001';
export type Interval = 'month' | 'year';
const PLAN: Record<Interval, { code: string; lookup: string; product: string }> = {
  month: { code: 'standard', lookup: 'miseview_standard_monthly', product: 'MiseView (per location)' },
  year: { code: 'standard_annual', lookup: 'miseview_standard_annual', product: 'MiseView annual (per location)' },
};
/**
 * Beta restaurants (founder, 2026-12-01): a further $100 off the annual plan per RESTAURANT, every year, so beta saves
 * $300/yr in total for one location (annual already saves $200 per location vs monthly). Applied by the server only to
 * restaurants the founder marked as beta (organizations.beta_tester), never by a public code anyone could type.
 */
const OLD_PUBLIC_CODE = 'BETA300';
export const BETA_COUPON = 'miseview-beta-annual-100-yearly';
/** At most this many restaurants can be marked as beta (founder, 2026-12-01). */
export const BETA_MAX_RESTAURANTS = 20;

/**
 * Stripe client, or null when billing isn't set up. A LIVE key (real money) is refused unless going live was
 * explicitly approved with STRIPE_LIVE_APPROVED=yes.
 */
let warnedLive = false;
export function stripeClient(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY ?? '';
  if (!/^(sk|rk)_(test|live)_/.test(key)) return null;
  if (/_live_/.test(key) && process.env.STRIPE_LIVE_APPROVED !== 'yes') {
    if (!warnedLive) { warnedLive = true; console.error('Stripe: a LIVE key is set but STRIPE_LIVE_APPROVED is not "yes", so billing is off. Set it to go live.'); }
    return null;
  }
  return new Stripe(key, { maxNetworkRetries: 2, timeout: 20_000, appInfo: { name: 'MiseView' } });
}
export const stripeIsTest = () => /_(test)_/.test(process.env.STRIPE_SECRET_KEY ?? '');

/** The per-location price for monthly or annual billing, created once from public.plans (found by lookup key, never duplicated). */
export async function planPriceId(stripe: Stripe, interval: Interval = 'month'): Promise<string> {
  const cfg = PLAN[interval];
  const db = adminClient();
  const { data: plan } = await db.from('plans').select('code, name, price_cents_per_location, currency, billing_interval, stripe_price_id').eq('code', cfg.code).single();
  if (!plan) throw new Error('plan missing');
  const fits = (p: Stripe.Price) => p.active && p.unit_amount === plan.price_cents_per_location && p.currency === plan.currency.toLowerCase() && p.recurring?.interval === plan.billing_interval;
  if (plan.stripe_price_id) {
    try {
      const p = await stripe.prices.retrieve(plan.stripe_price_id, { expand: ['product'] });
      if (fits(p) && typeof p.product === 'object' && !('deleted' in p.product && p.product.deleted) && (p.product as Stripe.Product).tax_code) return p.id;
    } catch { /* deleted or other account: find/create below */ }
  }
  const found = (await stripe.prices.list({ lookup_keys: [cfg.lookup], active: true, limit: 1 })).data[0];
  const oldProduct = found ? (typeof found.product === 'string' ? found.product : found.product.id) : null;
  const price = found && fits(found) ? found : await stripe.prices.create({
    currency: plan.currency.toLowerCase(), unit_amount: plan.price_cents_per_location, recurring: { interval: plan.billing_interval as Interval },
    lookup_key: cfg.lookup, transfer_lookup_key: true,
    // A price change keeps the same Stripe product (so discounts tied to it keep working).
    ...(oldProduct ? { product: oldProduct } : { product_data: { name: cfg.product, tax_code: TAX_CODE } }),
  });
  if (found && found.id !== price.id) {
    // The new price becomes the product's main price; the old one stops being offered.
    if (oldProduct) await stripe.products.update(oldProduct, { default_price: price.id });
    if (found.active) await stripe.prices.update(found.id, { active: false });
  }
  const productId = typeof price.product === 'string' ? price.product : price.product.id;
  const product = await stripe.products.retrieve(productId);
  if (!product.tax_code) await stripe.products.update(productId, { tax_code: TAX_CODE });
  await db.from('plans').update({ stripe_price_id: price.id }).eq('code', cfg.code);
  return price.id;
}

/**
 * The beta coupon ($100 off the annual plan, every year), created if missing. Any public BETA300 promotion code from
 * before is switched off: the discount is now given only by the server to marked beta restaurants. Safe to run again.
 */
export async function ensureBetaCoupon(stripe: Stripe): Promise<string> {
  const annualPrice = await stripe.prices.retrieve(await planPriceId(stripe, 'year'));
  const annualProduct = typeof annualPrice.product === 'string' ? annualPrice.product : annualPrice.product.id;
  try { await stripe.coupons.retrieve(BETA_COUPON); } catch {
    await stripe.coupons.create({ id: BETA_COUPON, name: 'Beta: extra $100 off annual, every year', amount_off: 10000, currency: 'usd', duration: 'forever', applies_to: { products: [annualProduct] } });
  }
  const publicCodes = (await stripe.promotionCodes.list({ code: OLD_PUBLIC_CODE, active: true, limit: 10 })).data;
  for (const pc of publicCodes) await stripe.promotionCodes.update(pc.id, { active: false });
  return BETA_COUPON;
}

/** The card's fingerprint (same card = same fingerprint, whoever's account it's on), or null if there's no card. */
async function cardFingerprint(stripe: Stripe, sub: Stripe.Subscription): Promise<string | null> {
  let pm: string | Stripe.PaymentMethod | null = sub.default_payment_method;
  if (!pm) {
    const c = await stripe.customers.retrieve(typeof sub.customer === 'string' ? sub.customer : sub.customer.id);
    pm = 'deleted' in c && c.deleted ? null : (c as Stripe.Customer).invoice_settings?.default_payment_method ?? null;
  }
  if (!pm) return null;
  const obj = typeof pm === 'string' ? await stripe.paymentMethods.retrieve(pm) : pm;
  return obj.card?.fingerprint ?? null;
}

/**
 * One free trial per card: the first subscription to trial with a card owns it; a later trial with the same card
 * (e.g. a second account) is ended at once, so it bills normally. Also records that the owners used their trial.
 */
async function oneTrialPerCard(stripe: Stripe, sub: Stripe.Subscription, orgId: string): Promise<Stripe.Subscription> {
  const db = adminClient();
  const { data: owners } = await db.from('memberships').select('user_id').eq('org_id', orgId).eq('role', 'owner');
  const ids = (owners ?? []).map((o) => o.user_id);
  if (ids.length) await db.from('profiles').update({ trial_used_at: new Date().toISOString() }).in('id', ids).is('trial_used_at', null);
  const fp = await cardFingerprint(stripe, sub);
  if (!fp || fp.length < 8 || fp.length > 64) return sub;
  const { error } = await db.from('trial_cards').upsert({ fingerprint: fp, subscription_id: sub.id }, { onConflict: 'fingerprint', ignoreDuplicates: true });
  if (error) throw new Error(`trial card check failed (${error.code})`);
  const { data: seen } = await db.from('trial_cards').select('subscription_id').eq('fingerprint', fp).single();
  if (!seen?.subscription_id || seen.subscription_id === sub.id) return sub;
  console.warn('stripe: card already used for a free trial; ending this trial now');
  return stripe.subscriptions.update(sub.id, { trial_end: 'now', proration_behavior: 'none' });
}

const ts = (s: number | null | undefined) => (s ? new Date(s * 1000).toISOString() : null);

/** Subscription states that still bill or can come back without a new checkout. */
const LIVE = new Set<string>(['active', 'trialing', 'past_due', 'unpaid', 'paused']);
export const isLive = (status: string) => LIVE.has(status);

/** Thrown by checkoutUrl when Stripe already holds a live subscription for this restaurant's customer. */
export class AlreadySubscribedError extends Error { constructor() { super('already subscribed'); } }

/** The customer's live subscription in Stripe itself (not our copy, which a slow webhook can leave behind), or null. */
export async function liveSubscriptionFor(stripe: Stripe, customerId: string): Promise<Stripe.Subscription | null> {
  const list = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 20 });
  return list.data.find((x) => isLive(x.status)) ?? null;
}

/** Copy a Stripe subscription's state onto the organization (always re-read from Stripe, so event order can't matter). */
export async function syncSubscription(stripe: Stripe, subscriptionId: string): Promise<string | null> {
  let sub: Stripe.Subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
  const db = adminClient();
  let orgId: string | null = sub.metadata?.org_id ?? null;
  if (!orgId) {
    const { data } = await db.from('subscriptions').select('org_id').eq('stripe_customer_id', customerId).maybeSingle();
    orgId = data?.org_id ?? null;
  }
  if (!orgId) { console.error('stripe sync: no organization for subscription'); return null; }
  // The restaurant was deleted: make sure nothing keeps billing for it.
  const { data: org } = await db.from('organizations').select('id').eq('id', orgId).maybeSingle();
  if (!org) {
    if (!['canceled', 'incomplete_expired'].includes(sub.status)) {
      console.warn('stripe sync: subscription for a deleted restaurant; cancelling it');
      await stripe.subscriptions.cancel(sub.id);
    }
    return null;
  }
  const { data: prev } = await db.from('subscriptions').select('status, past_due_since, stripe_subscription_id').eq('org_id', orgId).maybeSingle();
  // A different subscription than the one on file (a late event for an old, cancelled one, or a duplicate checkout)
  // never replaces the restaurant's current subscription while that one is still live in Stripe.
  if (prev?.stripe_subscription_id && prev.stripe_subscription_id !== sub.id) {
    let current: Stripe.Subscription | null = null;
    try { current = await stripe.subscriptions.retrieve(prev.stripe_subscription_id); } catch { current = null; }
    if (current && isLive(current.status)) {
      if (isLive(sub.status)) {
        if (sub.status === 'trialing') {
          // Nothing has been charged on a trial: cancel the duplicate so it never bills.
          console.warn('stripe sync: second subscription for one restaurant during its trial; cancelling the duplicate');
          await stripe.subscriptions.cancel(sub.id);
        } else {
          console.error('stripe sync: second PAID subscription for one restaurant; cancel and refund it in Stripe', { org: orgId, subscription: sub.id });
        }
      }
      return orgId;
    }
  }
  if (sub.status === 'trialing') sub = await oneTrialPerCard(stripe, sub, orgId);
  const item = sub.items.data[0];
  const interval = item?.price?.recurring?.interval === 'year' ? 'year' : 'month';
  // The 7-day grace after a failed payment counts from when it first failed (kept while it stays past due).
  const pastDueSince = sub.status === 'past_due' ? (prev?.status === 'past_due' && prev.past_due_since ? prev.past_due_since : new Date().toISOString()) : null;
  const { error } = await db.from('subscriptions').update({
    past_due_since: pastDueSince,
    status: sub.status, plan_code: PLAN[interval].code, stripe_customer_id: customerId, stripe_subscription_id: sub.id,
    quantity: item?.quantity ?? 1, current_period_end: ts(item?.current_period_end), trial_ends_at: ts(sub.trial_end),
    cancel_at: ts(sub.cancel_at), cancel_at_period_end: sub.cancel_at_period_end,
    ...(sub.status === 'active' || sub.status === 'trialing' ? { last_payment_error: null } : {}),
  }).eq('org_id', orgId);
  if (error) throw new Error(`subscription save failed (${error.code})`);
  return orgId;
}

/**
 * Stripe Checkout: $179 × active locations monthly, or the annual price × locations yearly. The 14-day free trial is
 * once per restaurant AND once per person (and once per card, checked when the subscription starts); a card is always
 * collected (no charge until the trial ends). Beta restaurants on the annual plan get the beta discount automatically.
 */
export async function checkoutUrl(stripe: Stripe, org: { id: string; name: string }, user: { id: string; email: string | null }, interval: Interval = 'month'): Promise<string> {
  const db = adminClient();
  const email = user.email;
  const [{ data: sub }, { count }, { data: plan }, { data: profile }, { data: orgRow }] = await Promise.all([
    db.from('subscriptions').select('status, stripe_customer_id, stripe_subscription_id').eq('org_id', org.id).single(),
    db.from('locations').select('id', { count: 'exact', head: true }).eq('org_id', org.id).eq('active', true),
    db.from('plans').select('trial_days').eq('code', PLAN[interval].code).single(),
    db.from('profiles').select('trial_used_at').eq('id', user.id).maybeSingle(),
    db.from('organizations').select('beta_tester').eq('id', org.id).single(),
  ]);
  let customer = sub?.stripe_customer_id ?? null;
  if (!customer) {
    // Same key for the same restaurant: two quick clicks get one Stripe customer, not two.
    customer = (await stripe.customers.create({ name: org.name.slice(0, 200), ...(email ? { email } : {}), metadata: { org_id: org.id } }, { idempotencyKey: `mv-customer-${org.id}` })).id;
    await db.from('subscriptions').update({ stripe_customer_id: customer }).eq('org_id', org.id);
  } else {
    // Ask Stripe, not our copy: right after a checkout the webhook may not have arrived yet.
    const live = await liveSubscriptionFor(stripe, customer);
    if (live) { await syncSubscription(stripe, live.id); throw new AlreadySubscribedError(); }
    // Close any checkout page still open from an earlier click, so only the newest one can start a subscription.
    const open = await stripe.checkout.sessions.list({ customer, status: 'open', limit: 20 });
    for (const o of open.data) { try { await stripe.checkout.sessions.expire(o.id); } catch { /* finished meanwhile */ } }
  }
  // One free trial per restaurant: not again after a subscription existed (e.g. cancelled and coming back).
  const firstTime = !sub?.stripe_subscription_id && sub?.status !== 'canceled' && !profile?.trial_used_at;
  const beta = interval === 'year' && orgRow?.beta_tester === true;
  const trialDays = firstTime ? plan?.trial_days ?? 14 : 0;
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription', customer, client_reference_id: org.id,
    line_items: [{ price: await planPriceId(stripe, interval), quantity: Math.max(1, count ?? 1) }],
    subscription_data: { metadata: { org_id: org.id }, ...(trialDays > 0 ? { trial_period_days: trialDays } : {}) },
    payment_method_collection: 'always', // card required, even during the free trial
    ...(beta ? { discounts: [{ coupon: await ensureBetaCoupon(stripe) }] } : {}),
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

/**
 * Keep the billed number of locations equal to the active locations. Founder's decision (2026-12-03): the change is
 * charged right away, prorated for the rest of the current month or billing year (an invoice paid now with the card on
 * file); closing a location leaves a credit for the next invoice, never a refund. During the free trial nothing is
 * charged. If the card fails, the subscription goes past due and the usual 7-day grace applies.
 */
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
  await stripe.subscriptions.update(s.id, { items: [{ id: item.id, quantity: want }], proration_behavior: s.status === 'trialing' ? 'none' : 'always_invoice' });
  await syncSubscription(stripe, s.id);
}

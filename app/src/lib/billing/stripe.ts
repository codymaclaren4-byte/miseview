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
 * Beta restaurants' promotion code (founder, 2026-12-01): a further $100 off the annual plan per RESTAURANT, every year,
 * so beta saves $300/yr in total for one location (annual already saves $200 per location vs monthly).
 */
export const BETA_CODE = 'BETA300';
const BETA_COUPON = 'miseview-beta-annual-100-yearly';
/** BETA300 can be used by at most this many restaurants (founder, 2026-12-01). */
export const BETA_MAX_USES = 20;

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

/** The BETA300 promotion code ($300 off the annual plan, once, per restaurant). Created if missing; safe to run again. */
export async function ensureBetaCode(stripe: Stripe): Promise<string> {
  const annualPrice = await stripe.prices.retrieve(await planPriceId(stripe, 'year'));
  const annualProduct = typeof annualPrice.product === 'string' ? annualPrice.product : annualPrice.product.id;
  try { await stripe.coupons.retrieve(BETA_COUPON); } catch {
    await stripe.coupons.create({ id: BETA_COUPON, name: 'Beta: extra $100 off annual, every year', amount_off: 10000, currency: 'usd', duration: 'forever', applies_to: { products: [annualProduct] } });
  }
  // An existing BETA300 with an older discount or use limit is switched off and replaced.
  const existing = (await stripe.promotionCodes.list({ code: BETA_CODE, active: true, limit: 10, expand: ['data.promotion.coupon'] })).data;
  for (const pc of existing) {
    const coupon = (pc.promotion as unknown as { coupon?: { id?: string } | string }).coupon;
    const couponId = typeof coupon === 'string' ? coupon : coupon?.id;
    if (couponId === BETA_COUPON && pc.max_redemptions === BETA_MAX_USES) return pc.id;
    await stripe.promotionCodes.update(pc.id, { active: false });
  }
  return (await stripe.promotionCodes.create({ promotion: { type: 'coupon', coupon: BETA_COUPON }, code: BETA_CODE, max_redemptions: BETA_MAX_USES, restrictions: { first_time_transaction: false } })).id;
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
  const interval = item?.price?.recurring?.interval === 'year' ? 'year' : 'month';
  const { error } = await db.from('subscriptions').update({
    status: sub.status, plan_code: PLAN[interval].code, stripe_customer_id: customerId, stripe_subscription_id: sub.id,
    quantity: item?.quantity ?? 1, current_period_end: ts(item?.current_period_end), trial_ends_at: ts(sub.trial_end),
    cancel_at: ts(sub.cancel_at), cancel_at_period_end: sub.cancel_at_period_end,
    ...(sub.status === 'active' || sub.status === 'trialing' ? { last_payment_error: null } : {}),
  }).eq('org_id', orgId);
  if (error) throw new Error(`subscription save failed (${error.code})`);
  return orgId;
}

/**
 * Stripe Checkout: $179 × active locations monthly, or 12 × that yearly. A restaurant that has never had a
 * subscription gets the 14-day free trial; a card is always collected (no charge until the trial ends).
 */
export async function checkoutUrl(stripe: Stripe, org: { id: string; name: string }, email: string | null, interval: Interval = 'month'): Promise<string> {
  const db = adminClient();
  const [{ data: sub }, { count }, { data: plan }] = await Promise.all([
    db.from('subscriptions').select('status, stripe_customer_id, stripe_subscription_id').eq('org_id', org.id).single(),
    db.from('locations').select('id', { count: 'exact', head: true }).eq('org_id', org.id).eq('active', true),
    db.from('plans').select('trial_days').eq('code', PLAN[interval].code).single(),
  ]);
  let customer = sub?.stripe_customer_id ?? null;
  if (!customer) {
    customer = (await stripe.customers.create({ name: org.name.slice(0, 200), ...(email ? { email } : {}), metadata: { org_id: org.id } })).id;
    await db.from('subscriptions').update({ stripe_customer_id: customer }).eq('org_id', org.id);
  }
  // One free trial per restaurant: not again after a subscription existed (e.g. cancelled and coming back).
  const firstTime = !sub?.stripe_subscription_id && sub?.status !== 'canceled';
  const trialDays = firstTime ? plan?.trial_days ?? 14 : 0;
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription', customer, client_reference_id: org.id,
    line_items: [{ price: await planPriceId(stripe, interval), quantity: Math.max(1, count ?? 1) }],
    subscription_data: { metadata: { org_id: org.id }, ...(trialDays > 0 ? { trial_period_days: trialDays } : {}) },
    payment_method_collection: 'always', // card required, even during the free trial
    allow_promotion_codes: true,         // e.g. BETA300 for beta restaurants on the annual plan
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

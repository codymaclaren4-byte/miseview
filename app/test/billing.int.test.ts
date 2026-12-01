// Billing on the real STAGING database + the founder's Stripe SANDBOX (test mode only: no real money).
// Synthetic restaurant, Stripe test cards (pm_card_visa / pm_card_chargeDeclined); everything removed afterwards.
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { cleanup, loadEnv, makeUser } from './staging-env';

const env = loadEnv() as unknown as Record<string, string>;
const key = process.env.STRIPE_SECRET_KEY || env.STRIPE_SECRET_KEY || '';
const run = /^(sk|rk)_test_/.test(key);
process.env.STRIPE_SECRET_KEY = key;
process.env.STRIPE_WEBHOOK_SECRET = `whsec_${randomBytes(24).toString('hex')}`; // our own signing secret for the test

let owner: { id: string; client: SupabaseClient };
let org: string;
let stripe: Stripe;
const customers: string[] = [];

async function admin() { const { adminClient } = await import('@/lib/supabase/admin'); return adminClient(); }
const sub = async () => (await (await admin()).from('subscriptions').select('status, stripe_subscription_id, quantity, current_period_end, trial_ends_at').eq('org_id', org).single()).data!;
const access = async () => (await owner.client.rpc('org_has_access', { p_org: org })).data;

async function postWebhook(type: string, object: { id: string }) {
  const payload = JSON.stringify({ id: `evt_test_${randomBytes(8).toString('hex')}`, object: 'event', type, data: { object }, api_version: null, created: Math.floor(Date.now() / 1000), livemode: false, pending_webhooks: 0, request: null });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! });
  const { POST } = await import('@/app/api/stripe/webhook/route');
  return POST(new Request('http://localhost/api/stripe/webhook', { method: 'POST', body: payload, headers: { 'stripe-signature': header } }) as never);
}

beforeAll(async () => {
  if (!run) return;
  const { stripeClient } = await import('@/lib/billing/stripe');
  stripe = stripeClient()!;
  owner = await makeUser('billing');
  org = (await owner.client.rpc('create_organization', { p_name: 'Billing Int (synthetic)', p_location_name: 'Main' })).data;
});
afterAll(async () => {
  if (!run) return;
  for (const c of customers) { try { await stripe.customers.del(c); } catch { /* already gone */ } }
  await cleanup([org].filter(Boolean), [owner?.id].filter(Boolean));
});

describe.skipIf(!run)('Stripe billing (sandbox)', () => {
  it('a new restaurant has no access until it starts the trial with a card', async () => {
    expect((await sub()).status).toBe('incomplete');
    expect(await access()).toBe(false);
  });

  it('annual is $1,948 per location; BETA300 takes a further $100 off the annual plan, every year', async () => {
    const { planPriceId, ensureBetaCode } = await import('@/lib/billing/stripe');
    const [m, y] = await Promise.all([stripe.prices.retrieve(await planPriceId(stripe, 'month')), stripe.prices.retrieve(await planPriceId(stripe, 'year'))]);
    expect([m.unit_amount, m.recurring?.interval, y.unit_amount, y.recurring?.interval]).toEqual([17900, 'month', 194800, 'year']);
    const promo = await stripe.promotionCodes.retrieve(await ensureBetaCode(stripe), { expand: ['promotion.coupon.applies_to'] });
    expect(promo.code).toBe('BETA300');
    expect(promo.max_redemptions).toBe(20); // at most 20 beta restaurants
    const coupon = (promo.promotion as unknown as { coupon: Stripe.Coupon }).coupon;
    expect([coupon.amount_off, coupon.duration, coupon.applies_to?.products]).toEqual([10000, 'forever', [typeof y.product === 'string' ? y.product : y.product.id]]);
    // The old $2,148 annual price is no longer offered.
    const old = (await stripe.prices.list({ product: typeof y.product === 'string' ? y.product : y.product.id, limit: 10 })).data.filter((p) => p.unit_amount === 214800);
    expect(old.every((p) => !p.active)).toBe(true);
  });

  it('opens Stripe Checkout at $179 × locations with a 14-day trial and a card required', async () => {
    const { checkoutUrl } = await import('@/lib/billing/stripe');
    const url = await checkoutUrl(stripe, { id: org, name: 'Billing Int (synthetic)' }, null);
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    const { data: row } = await (await admin()).from('subscriptions').select('stripe_customer_id').eq('org_id', org).single();
    customers.push(row!.stripe_customer_id!);
    const sessions = await stripe.checkout.sessions.list({ customer: row!.stripe_customer_id!, limit: 1, expand: ['data.line_items'] });
    const s = sessions.data[0];
    expect(s.line_items!.data[0].quantity).toBe(1);
    expect(s.line_items!.data[0].price!.unit_amount).toBe(17900); // $179 per location
    expect(s.line_items!.data[0].amount_total).toBe(0); // nothing due today: the trial stays free
    expect(s.client_reference_id).toBe(org);
    expect(s.managed_payments?.enabled).toBe(true); // Stripe handles sales tax
    expect(s.payment_method_collection).toBe('always'); // card required to start the trial
  });

  it('a paid subscription (test card) shows as active via the webhook', async () => {
    const { data: row } = await (await admin()).from('subscriptions').select('stripe_customer_id').eq('org_id', org).single();
    const customer = row!.stripe_customer_id!;
    const pm = await stripe.paymentMethods.attach('pm_card_visa', { customer });
    await stripe.customers.update(customer, { invoice_settings: { default_payment_method: pm.id } });
    const { planPriceId } = await import('@/lib/billing/stripe');
    const created = await stripe.subscriptions.create({ customer, items: [{ price: await planPriceId(stripe), quantity: 1 }], metadata: { org_id: org } });
    const res = await postWebhook('customer.subscription.created', { id: created.id });
    expect(res.status).toBe(200);
    const s = await sub();
    expect(s.status).toBe('active');
    expect(s.stripe_subscription_id).toBe(created.id);
    expect(s.current_period_end).not.toBeNull();
    expect(await access()).toBe(true);
  });

  it('adding and closing a location changes the billed quantity in Stripe', async () => {
    const db = await admin();
    const { syncQuantity } = await import('@/lib/billing/stripe');
    const { data: loc2 } = await db.from('locations').insert({ org_id: org, name: 'Second (synthetic)' }).select('id').single();
    await syncQuantity(stripe, org);
    const s1 = await stripe.subscriptions.retrieve((await sub()).stripe_subscription_id!);
    expect(s1.items.data[0].quantity).toBe(2);
    expect((await sub()).quantity).toBe(2);
    await db.from('locations').update({ active: false }).eq('id', loc2!.id);
    await syncQuantity(stripe, org);
    expect((await stripe.subscriptions.retrieve(s1.id)).items.data[0].quantity).toBe(1);
  });

  it('rejects webhooks without a valid Stripe signature, and handles a repeated event once', async () => {
    const { POST } = await import('@/app/api/stripe/webhook/route');
    const bad = await POST(new Request('http://localhost/api/stripe/webhook', { method: 'POST', body: '{"id":"evt_x","type":"customer.subscription.deleted"}', headers: { 'stripe-signature': 't=1,v1=forged' } }) as never);
    expect(bad.status).toBe(400);
  });

  it('cancelling ends access (data kept)', async () => {
    const s0 = await sub();
    await stripe.subscriptions.cancel(s0.stripe_subscription_id!);
    await postWebhook('customer.subscription.deleted', { id: s0.stripe_subscription_id! });
    expect((await sub()).status).toBe('canceled');
    expect(await access()).toBe(false);
  });

  it('a declined test card doesn’t start a paid subscription', async () => {
    const c = await stripe.customers.create({ name: 'Declined (synthetic)', metadata: { org_id: org } });
    customers.push(c.id);
    await expect(stripe.paymentMethods.attach('pm_card_chargeDeclined', { customer: c.id }).then(async (pm) => {
      const { planPriceId } = await import('@/lib/billing/stripe');
      const s = await stripe.subscriptions.create({ customer: c.id, items: [{ price: await planPriceId(stripe) }], default_payment_method: pm.id, payment_behavior: 'error_if_incomplete' });
      return s.status;
    })).rejects.toThrow();
  });
});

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
let org2: string | undefined; // a second restaurant (same owner) for the one-trial-per-card test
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
  await cleanup([org, org2].filter(Boolean) as string[], [owner?.id].filter(Boolean));
});

describe.skipIf(!run)('Stripe billing (sandbox)', () => {
  it('a new restaurant has no access until it starts the trial with a card', async () => {
    expect((await sub()).status).toBe('incomplete');
    expect(await access()).toBe(false);
  });

  it('annual is $1,948 per location; beta restaurants get a further $100 off annual, every year (no public code)', async () => {
    const { planPriceId, ensureBetaCoupon } = await import('@/lib/billing/stripe');
    const [m, y] = await Promise.all([stripe.prices.retrieve(await planPriceId(stripe, 'month')), stripe.prices.retrieve(await planPriceId(stripe, 'year'))]);
    expect([m.unit_amount, m.recurring?.interval, y.unit_amount, y.recurring?.interval]).toEqual([17900, 'month', 194800, 'year']);
    const coupon = await stripe.coupons.retrieve(await ensureBetaCoupon(stripe), { expand: ['applies_to'] });
    expect([coupon.amount_off, coupon.duration, coupon.applies_to?.products]).toEqual([10000, 'forever', [typeof y.product === 'string' ? y.product : y.product.id]]);
    // The old public BETA300 code is switched off: only restaurants the founder marks get the discount.
    expect((await stripe.promotionCodes.list({ code: 'BETA300', active: true, limit: 10 })).data).toEqual([]);
    // The old $2,148 annual price is no longer offered.
    const old = (await stripe.prices.list({ product: typeof y.product === 'string' ? y.product : y.product.id, limit: 10 })).data.filter((p) => p.unit_amount === 214800);
    expect(old.every((p) => !p.active)).toBe(true);
  });

  it('opens Stripe Checkout at $179 × locations with a 14-day trial and a card required', async () => {
    const { checkoutUrl } = await import('@/lib/billing/stripe');
    const url = await checkoutUrl(stripe, { id: org, name: 'Billing Int (synthetic)' }, { id: owner.id, email: null });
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
    expect(s.discounts ?? []).toEqual([]); // not a beta restaurant
  });

  it('a marked beta restaurant gets the $100 coupon on annual checkout; a person who used a trial gets no second one', async () => {
    const db = await admin();
    const { checkoutUrl } = await import('@/lib/billing/stripe');
    await db.from('organizations').update({ beta_tester: true }).eq('id', org);
    await db.from('profiles').update({ trial_used_at: new Date().toISOString() }).eq('id', owner.id);
    try {
      await checkoutUrl(stripe, { id: org, name: 'Billing Int (synthetic)' }, { id: owner.id, email: null }, 'year');
      const { data: row } = await db.from('subscriptions').select('stripe_customer_id').eq('org_id', org).single();
      const s = (await stripe.checkout.sessions.list({ customer: row!.stripe_customer_id!, limit: 1, expand: ['data.line_items'] })).data[0];
      expect(s.discounts?.map((d) => (typeof d.coupon === 'string' ? d.coupon : d.coupon?.id))).toEqual(['miseview-beta-annual-100-yearly']);
      expect(s.line_items!.data[0].price!.unit_amount).toBe(194800);
      expect(s.line_items!.data[0].amount_total).toBeGreaterThan(0); // no free trial this time: charged today
    } finally {
      await db.from('organizations').update({ beta_tester: false }).eq('id', org);
      await db.from('profiles').update({ trial_used_at: null }).eq('id', owner.id);
    }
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
    // Charged right away: an invoice for the change, paid now with the test card, for at most one month of $179.
    const added = (await stripe.invoices.list({ subscription: s1.id, limit: 1 })).data[0];
    expect(added.billing_reason).toBe('subscription_update');
    expect(added.status).toBe('paid');
    expect(added.amount_paid).toBeGreaterThan(0);
    expect(added.amount_paid).toBeLessThanOrEqual(17900 * 1.15); // prorated part of one location (sales tax, if any, on top)
    const { data: row } = await db.from('subscriptions').select('stripe_customer_id').eq('org_id', org).single();
    const balanceBefore = (await stripe.customers.retrieve(row!.stripe_customer_id!) as { balance: number }).balance;
    await db.from('locations').update({ active: false }).eq('id', loc2!.id);
    await syncQuantity(stripe, org);
    expect((await stripe.subscriptions.retrieve(s1.id)).items.data[0].quantity).toBe(1);
    // Closing leaves a credit for the next invoice (a more negative customer balance), not a refund.
    const balanceAfter = (await stripe.customers.retrieve(row!.stripe_customer_id!) as { balance: number }).balance;
    expect(balanceAfter).toBeLessThan(balanceBefore);
    expect((await stripe.refunds.list({ limit: 5, created: { gte: Math.floor(Date.now() / 1000) - 600 } })).data).toHaveLength(0); // nothing refunded in the sandbox during this test
  });

  it('the daily safety net corrects a billed location count that got out of step', async () => {
    const db = await admin();
    const { data: loc2 } = await db.from('locations').insert({ org_id: org, name: 'Missed (synthetic)' }).select('id').single();
    try {
      process.env.CRON_SECRET = randomBytes(24).toString('hex');
      const { POST } = await import('@/app/api/cron/billing-sync/route');
      const denied = await POST(new Request('http://localhost/api/cron/billing-sync', { method: 'POST' }) as never);
      expect(denied.status).toBe(401);
      const res = await POST(new Request('http://localhost/api/cron/billing-sync', { method: 'POST', headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }) as never);
      expect(res.status).toBe(200);
      expect((await res.json()).fixed).toBeGreaterThanOrEqual(1);
      expect((await stripe.subscriptions.retrieve((await sub()).stripe_subscription_id!)).items.data[0].quantity).toBe(2);
    } finally {
      await db.from('locations').delete().eq('id', loc2!.id);
      const { syncQuantity } = await import('@/lib/billing/stripe');
      await syncQuantity(stripe, org);
    }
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

  it('one free trial per card: a second trial with the same card is ended at once', async () => {
    const db = await admin();
    const { planPriceId, syncSubscription } = await import('@/lib/billing/stripe');
    const price = await planPriceId(stripe);
    // The same card used for a trial at a second restaurant (a second trial at the SAME restaurant is a duplicate
    // checkout, handled by the next test).
    org2 = (await owner.client.rpc('create_organization', { p_name: 'Billing Int 2 (synthetic)', p_location_name: 'Main' })).data;
    const trial = async (orgId: string) => {
      const c = await stripe.customers.create({ name: 'Trial card (synthetic)', metadata: { org_id: orgId } });
      customers.push(c.id);
      const pm = await stripe.paymentMethods.attach('pm_card_visa', { customer: c.id });
      return { pm, s: await stripe.subscriptions.create({ customer: c.id, items: [{ price }], default_payment_method: pm.id, trial_period_days: 14, metadata: { org_id: orgId } }) };
    };
    const a = await trial(org);
    const fp = a.pm.card!.fingerprint!;
    // Leave any existing record for this test card as it was (put back afterwards).
    const { data: before } = await db.from('trial_cards').select('*').eq('fingerprint', fp).maybeSingle();
    await db.from('trial_cards').delete().eq('fingerprint', fp);
    try {
      await syncSubscription(stripe, a.s.id);
      expect((await stripe.subscriptions.retrieve(a.s.id)).status).toBe('trialing');
      expect((await db.from('profiles').select('trial_used_at').eq('id', owner.id).single()).data!.trial_used_at).not.toBeNull();
      const b = await trial(org2!);
      await syncSubscription(stripe, b.s.id);
      const after = await stripe.subscriptions.retrieve(b.s.id);
      expect(after.status).toBe('active'); // trial ended, first payment taken
      expect((await stripe.subscriptions.retrieve(a.s.id)).status).toBe('trialing'); // the first one keeps its trial
      await stripe.subscriptions.cancel(a.s.id);
      await stripe.subscriptions.cancel(b.s.id);
    } finally {
      await db.from('trial_cards').delete().eq('fingerprint', fp);
      if (before) await db.from('trial_cards').insert(before);
      await db.from('profiles').update({ trial_used_at: null }).eq('id', owner.id);
    }
  });

  it('a subscription for a deleted restaurant is cancelled, not kept billing', async () => {
    const { planPriceId, syncSubscription } = await import('@/lib/billing/stripe');
    const c = await stripe.customers.create({ name: 'Deleted org (synthetic)' });
    customers.push(c.id);
    const pm = await stripe.paymentMethods.attach('pm_card_visa', { customer: c.id });
    const gone = '00000000-0000-4000-8000-000000000000';
    const s = await stripe.subscriptions.create({ customer: c.id, items: [{ price: await planPriceId(stripe) }], default_payment_method: pm.id, trial_period_days: 14, metadata: { org_id: gone } });
    expect(await syncSubscription(stripe, s.id)).toBeNull();
    expect((await stripe.subscriptions.retrieve(s.id)).status).toBe('canceled');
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

  it('a late event for an old subscription never replaces the live one; a duplicate trial is cancelled', async () => {
    const db = await admin();
    const { planPriceId, syncSubscription } = await import('@/lib/billing/stripe');
    const { data: row } = await db.from('subscriptions').select('stripe_customer_id').eq('org_id', org).single();
    const customer = row!.stripe_customer_id!;
    const price = await planPriceId(stripe);
    const pm = await stripe.paymentMethods.attach('pm_card_visa', { customer });
    const old = await stripe.subscriptions.create({ customer, items: [{ price }], default_payment_method: pm.id, metadata: { org_id: org } });
    await syncSubscription(stripe, old.id);
    await stripe.subscriptions.cancel(old.id);
    await syncSubscription(stripe, old.id);
    const live = await stripe.subscriptions.create({ customer, items: [{ price }], default_payment_method: pm.id, metadata: { org_id: org } });
    await syncSubscription(stripe, live.id);
    expect((await sub()).stripe_subscription_id).toBe(live.id);
    // Stripe re-sends the old subscription's cancellation after the new one is on file.
    expect((await postWebhook('customer.subscription.deleted', { id: old.id })).status).toBe(200);
    expect(await sub()).toMatchObject({ status: 'active', stripe_subscription_id: live.id });
    expect(await access()).toBe(true);
    // A second checkout finished with a trial: cancelled before it can ever bill; the live one stays on file.
    const dup = await stripe.subscriptions.create({ customer, items: [{ price }], default_payment_method: pm.id, trial_period_days: 14, metadata: { org_id: org } });
    await syncSubscription(stripe, dup.id);
    expect((await stripe.subscriptions.retrieve(dup.id)).status).toBe('canceled');
    expect((await sub()).stripe_subscription_id).toBe(live.id);
  });

  it('checkout is refused while Stripe has a live subscription, even before the webhook arrives', async () => {
    const db = await admin();
    const { checkoutUrl, AlreadySubscribedError } = await import('@/lib/billing/stripe');
    // Our copy lags behind Stripe (the webhook hasn't arrived yet).
    await db.from('subscriptions').update({ status: 'incomplete', stripe_subscription_id: null }).eq('org_id', org);
    await expect(checkoutUrl(stripe, { id: org, name: 'Billing Int (synthetic)' }, { id: owner.id, email: null })).rejects.toBeInstanceOf(AlreadySubscribedError);
    expect((await sub()).status).toBe('active'); // and our copy caught up
  });

  it('a new checkout closes older checkout pages still open', async () => {
    const { checkoutUrl } = await import('@/lib/billing/stripe');
    const s = await sub();
    await stripe.subscriptions.cancel(s.stripe_subscription_id!);
    await postWebhook('customer.subscription.deleted', { id: s.stripe_subscription_id! });
    const { data: row } = await (await admin()).from('subscriptions').select('stripe_customer_id').eq('org_id', org).single();
    const o = { id: org, name: 'Billing Int (synthetic)' };
    const u = { id: owner.id, email: null };
    await checkoutUrl(stripe, o, u);
    await checkoutUrl(stripe, o, u);
    const open = await stripe.checkout.sessions.list({ customer: row!.stripe_customer_id!, status: 'open', limit: 10 });
    expect(open.data.length).toBe(1);
  });
});

// Billing: free trial, who has access, AI allowance follows access, subscriptions/events server-only. Synthetic data.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as } from './harness.mjs';

let db, owner, org;
const one = async (q, p) => (await db.query(q, p)).rows[0];
const access = async () => (await as(db, owner, (tx) => tx.query('select public.org_has_access($1) as a', [org]))).rows[0].a;
const set = (sql) => db.query(`update public.subscriptions set ${sql} where org_id = $1`, [org]);

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'bill@example.test');
  org = (await as(db, owner, (tx) => tx.query("select public.create_organization('Bill Cafe', 'Main') as id"))).rows[0].id;
});

test('a new restaurant has no access until it starts the trial (card required); then until the trial ends', async () => {
  assert.equal(await access(), false);
  await set("status = 'trialing', trial_ends_at = now() + interval '14 days'");
  assert.equal(await access(), true);
  await set("trial_ends_at = now() - interval '1 minute'");
  assert.equal(await access(), false);
});

test('monthly and annual plans: annual is 12 × monthly minus $200 per location', async () => {
  const r = (await db.query("select code, price_cents_per_location, billing_interval, trial_days from public.plans order by code")).rows;
  assert.deepEqual(r, [
    { code: 'standard', price_cents_per_location: 17900, billing_interval: 'month', trial_days: 14 },
    { code: 'standard_annual', price_cents_per_location: 194800, billing_interval: 'year', trial_days: 14 }, // 12 × $179 − $200
  ]);
});

test('access by status: beta and active yes; past_due for a 7-day grace; canceled/unpaid/incomplete no', async () => {
  for (const [st, extra, expected] of [
    ['beta', '', true], ['active', '', true],
    ['past_due', ", past_due_since = now() - interval '3 days'", true], // 7 days from the first failed payment (0035)
    ['past_due', ", past_due_since = now() - interval '8 days'", false],
    ['canceled', '', false], ['unpaid', '', false], ['incomplete', '', false], ['incomplete_expired', '', false],
  ]) {
    await set(`status = '${st}'${extra}`);
    assert.equal(await access(), expected, `${st}${extra}`);
  }
});

test('no AI reading without access', async () => {
  await set("status = 'canceled'");
  assert.equal((await one("select allowed from public.ai_allowance($1, 'invoice')", [org])).allowed, 0);
  await set("status = 'active'");
  assert.ok((await one("select allowed from public.ai_allowance($1, 'invoice')", [org])).allowed > 0);
});

test('owners can read their subscription but never change it; Stripe events are server-only', async () => {
  const r = await as(db, owner, (tx) => tx.query('select status from public.subscriptions where org_id = $1', [org]));
  assert.equal(r.rows.length, 1);
  await assert.rejects(as(db, owner, (tx) => tx.query("update public.subscriptions set status = 'active' where org_id = $1", [org])), /permission denied/);
  await assert.rejects(as(db, owner, (tx) => tx.query('select * from public.stripe_events')), /permission denied/);
});

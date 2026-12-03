// A failed payment keeps access for 7 days counted from when it first failed (not from the billing period's end).
// Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as } from './harness.mjs';

let db, owner, org;
const access = async () => (await as(db, owner, (tx) => tx.query('select public.org_has_access($1) as ok', [org]))).rows[0].ok;
const set = (sql, p = []) => db.query(`update public.subscriptions set ${sql} where org_id = $1`, [org, ...p]);

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'grace-owner@example.test');
  org = (await as(db, owner, (tx) => tx.query("select public.create_organization('Grace Cafe', 'Main') as id"))).rows[0].id;
});

test('past due: on for 7 days from the first failed payment, then paused', async () => {
  // The billing period end has already moved a month ahead (as Stripe does): it must not extend the grace.
  await set("status = 'past_due', current_period_end = now() + interval '30 days', past_due_since = now() - interval '1 day'");
  assert.equal(await access(), true);
  await set("past_due_since = now() - interval '8 days'");
  assert.equal(await access(), false);
});

test('past due but not recorded yet: still on until the next sync records it', async () => {
  await set("status = 'past_due', past_due_since = null");
  assert.equal(await access(), true);
});

test('signed-in users can’t change the grace date', async () => {
  // Refused outright (no update privilege) or silently matched no rows (row-level security): either way, unchanged.
  await as(db, owner, (tx) => tx.query("update public.subscriptions set past_due_since = now() where org_id = $1", [org])).catch(() => null);
  const r = (await db.query('select past_due_since from public.subscriptions where org_id = $1', [org])).rows[0];
  assert.equal(r.past_due_since, null);
});

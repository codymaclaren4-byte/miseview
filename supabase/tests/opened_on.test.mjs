// Restaurant opening date (Spending "All time" estimates): owners and managers set it, chefs and other restaurants can't.
// Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as } from './harness.mjs';

let db, owner, manager, chef, outsider, org;
const openedOn = async () => (await db.query("select opened_on::text as d from public.organizations where id = $1", [org])).rows[0].d;
const setAs = (who, d) => as(db, who, (tx) => tx.query('update public.organizations set opened_on = $2 where id = $1', [org, d])).catch(() => null);

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'open-owner@example.test');
  manager = await createUser(db, 'open-manager@example.test');
  chef = await createUser(db, 'open-chef@example.test');
  outsider = await createUser(db, 'open-outsider@example.test');
  org = (await as(db, owner, (tx) => tx.query("select public.create_organization('Opening Cafe', 'Main') as id"))).rows[0].id;
  await as(db, outsider, (tx) => tx.query("select public.create_organization('Other Cafe', 'Main')"));
  await db.query("insert into public.memberships (org_id, user_id, role) values ($1, $2, 'manager'), ($1, $3, 'chef')", [org, manager, chef]);
});

test('the owner and a manager can set the opening date', async () => {
  await setAs(owner, '2024-03-15');
  assert.equal(await openedOn(), '2024-03-15');
  await setAs(manager, '2024-04-01');
  assert.equal(await openedOn(), '2024-04-01');
});

test('a chef and another restaurant cannot change it, and nonsense dates are refused', async () => {
  await setAs(chef, '2020-01-01');
  await setAs(outsider, '2019-01-01');
  await setAs(owner, '1800-01-01');
  assert.equal(await openedOn(), '2024-04-01');
});

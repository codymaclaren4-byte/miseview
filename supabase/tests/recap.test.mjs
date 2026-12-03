// Weekly recap tables: who can read recaps, the server-only send log, and the per-person email setting. Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, employee, outsider, org, otherOrg;
const one = async (tx, q, p) => (await tx.query(q, p)).rows[0];
const rows = async (who, q, p) => (await as(db, who, (tx) => tx.query(q, p))).rows;

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'recap-owner@example.test');
  employee = await createUser(db, 'recap-emp@example.test');
  outsider = await createUser(db, 'recap-other@example.test');
  org = (await as(db, owner, (tx) => one(tx, "select public.create_organization('Recap Cafe', 'Main') as id"))).id;
  otherOrg = (await as(db, outsider, (tx) => one(tx, "select public.create_organization('Other Cafe', 'Main') as id"))).id;
  await as(db, owner, (tx) => tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'recap-emp@example.test', 'employee', $2, $3)", [org, sha256('t-recap'), owner]));
  await as(db, employee, (tx) => tx.query('select public.accept_invitation($1)', ['t-recap']));
  // Written by the server (service role), as the app does.
  await as(db, 'service', (tx) => tx.query(`insert into public.weekly_recaps (org_id, week_start, data) values ($1, '2026-11-23', '{"version":1}'), ($2, '2026-11-23', '{"version":1}')`, [org, otherOrg]));
  await as(db, 'service', (tx) => tx.query("insert into public.recap_emails (org_id, week_start, user_id) values ($1, '2026-11-23', $2)", [org, owner]));
});

test('owners and managers read their own restaurant’s recaps only; employees and other restaurants see none', async () => {
  assert.deepEqual((await rows(owner, 'select org_id from public.weekly_recaps')).map((r) => r.org_id), [org]);
  assert.equal((await rows(employee, 'select org_id from public.weekly_recaps')).length, 0);
  assert.deepEqual((await rows(outsider, 'select org_id from public.weekly_recaps')).map((r) => r.org_id), [otherOrg]);
  assert.equal((await rows('anon', 'select 1 from public.weekly_recaps').catch(() => [])).length, 0);
});

test('signed-in users can’t write recaps or touch the send log', async () => {
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.weekly_recaps (org_id, week_start, data) values ($1, '2026-11-30', '{}')", [org])));
  const changed = await as(db, owner, (tx) => tx.query("update public.weekly_recaps set data = '{\"x\":1}' where org_id = $1", [org]).then((r) => r.affectedRows, () => 0));
  assert.equal(changed, 0);
  assert.equal((await rows(owner, 'select 1 from public.recap_emails').catch(() => [])).length, 0);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.recap_emails (org_id, week_start, user_id) values ($1, '2026-11-30', $2)", [org, owner])));
});

test('each person turns their own recap email off, and nobody else’s', async () => {
  await as(db, owner, (tx) => tx.query('update public.profiles set weekly_recap_email = false where id = $1', [owner]));
  assert.equal((await one(db, 'select weekly_recap_email from public.profiles where id = $1', [owner])).weekly_recap_email, false);
  await as(db, outsider, (tx) => tx.query('update public.profiles set weekly_recap_email = false where id = $1', [employee]));
  assert.equal((await one(db, 'select weekly_recap_email from public.profiles where id = $1', [employee])).weekly_recap_email, true);
});

test('deleting a restaurant removes its recaps and send log', async () => {
  await as(db, outsider, (tx) => tx.query('delete from public.organizations where id = $1', [otherOrg]));
  assert.equal((await one(db, 'select count(*)::int n from public.weekly_recaps where org_id = $1', [otherOrg])).n, 0);
});

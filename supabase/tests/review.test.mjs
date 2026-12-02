// Overnight review fixes: location rules, access lookup, beta flag, trial cards. Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, manager, org, loc;
const one = async (tx, q, p) => (await tx.query(q, p)).rows[0];

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'rev-owner@example.test');
  manager = await createUser(db, 'rev-mgr@example.test');
  org = (await as(db, owner, (tx) => one(tx, "select public.create_organization('Review Cafe', 'Main') as id"))).id;
  loc = (await one(db, 'select id from public.locations where org_id = $1', [org])).id;
  await as(db, owner, (tx) => tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'rev-mgr@example.test', 'manager', $2, $3)", [org, sha256('t-rev'), owner]));
  await as(db, manager, (tx) => tx.query('select public.accept_invitation($1)', ['t-rev']));
});

test('only the owner can add, close or reopen a location; managers can still rename', async () => {
  await assert.rejects(as(db, manager, (tx) => tx.query("insert into public.locations (org_id, name) values ($1, 'Sneaky')", [org])), /Only the owner/);
  await assert.rejects(as(db, manager, (tx) => tx.query('update public.locations set active = false where id = $1', [loc])), /Only the owner/);
  await as(db, manager, (tx) => tx.query("update public.locations set name = 'Main St' where id = $1", [loc]));
  await as(db, owner, (tx) => tx.query("insert into public.locations (org_id, name) values ($1, 'Second')", [org]));
  assert.equal((await one(db, 'select count(*)::int n from public.locations where org_id = $1', [org])).n, 2);
});

test('my_org_access reports each restaurant once; a never-started trial has no access', async () => {
  const r = (await as(db, owner, (tx) => tx.query('select * from public.my_org_access()'))).rows;
  assert.deepEqual(r.map((x) => [x.org_id, x.has_access]), [[org, false]]);
});

test('beta flag and trial cards are not writable by signed-in users', async () => {
  await assert.rejects(as(db, owner, (tx) => tx.query('update public.organizations set beta_tester = true where id = $1', [org])), /permission denied/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.trial_cards (fingerprint) values ('abcdefgh12')")), /permission denied/);
});

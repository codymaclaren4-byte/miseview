// Managers can cancel chef/employee invitations but not the owner's manager invitations. Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, manager, org;
const invite = async (email, role) => (await db.query(
  'insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, $2, $3, $4, $5) returning id',
  [org, email, role, sha256(email), owner])).rows[0].id;
const revokedAt = async (id) => (await db.query('select revoked_at from public.invitations where id = $1', [id])).rows[0].revoked_at;
const revokeAs = (who, id) => as(db, who, (tx) => tx.query('update public.invitations set revoked_at = now() where id = $1', [id])).catch(() => null);

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'inv-owner@example.test');
  manager = await createUser(db, 'inv-manager@example.test');
  org = (await as(db, owner, (tx) => tx.query("select public.create_organization('Invite Cafe', 'Main') as id"))).rows[0].id;
  await db.query("insert into public.memberships (org_id, user_id, role) values ($1, $2, 'manager')", [org, manager]);
});

test('a manager cannot cancel a manager invitation the owner sent', async () => {
  const id = await invite('new-manager@example.test', 'manager');
  await revokeAs(manager, id);
  assert.equal(await revokedAt(id), null);
});

test('a manager can cancel a chef invitation', async () => {
  const id = await invite('new-chef@example.test', 'chef');
  await revokeAs(manager, id);
  assert.notEqual(await revokedAt(id), null);
});

test('the owner can cancel a manager invitation', async () => {
  const id = await invite('other-manager@example.test', 'manager');
  await revokeAs(owner, id);
  assert.notEqual(await revokedAt(id), null);
});

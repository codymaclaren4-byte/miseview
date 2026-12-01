// POS connections: tokens never readable from the browser; managers see their own connections only. Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, employee, outsider, org, conn;
const one = async (tx, sql, p) => (await tx.query(sql, p)).rows[0];

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'owner@example.test');
  employee = await createUser(db, 'emp@example.test');
  outsider = await createUser(db, 'out@example.test');
  org = (await as(db, owner, (tx) => one(tx, "select public.create_organization('POS Cafe', 'Main') as id"))).id;
  await as(db, outsider, (tx) => tx.query("select public.create_organization('Other', 'Main')"));
  await as(db, owner, (tx) => tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'emp@example.test', 'employee', $2, $3)", [org, sha256('t-emp'), owner]));
  await as(db, employee, (tx) => tx.query('select public.accept_invitation($1)', ['t-emp']));
  // The server (service role) writes connections and tokens.
  conn = (await one(db, "insert into public.pos_connections (org_id, provider, merchant_id, merchant_name) values ($1, 'square', 'SYNTH-M1', 'Synthetic') returning id", [org])).id;
  await db.query("insert into public.pos_tokens (connection_id, access_token_enc, refresh_token_enc) values ($1, 'v1.x', 'v1.y')", [conn]);
});

test('tokens are never readable by signed-in users, not even the owner', async () => {
  await assert.rejects(as(db, owner, (tx) => tx.query('select * from public.pos_tokens')), /permission denied/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.pos_tokens (connection_id, access_token_enc, refresh_token_enc) values ($1, 'a', 'b')", [conn])), /permission denied/);
});

test('owners see their connection; employees and other restaurants do not; nobody writes it from the browser', async () => {
  assert.equal((await as(db, owner, (tx) => one(tx, 'select count(*)::int n from public.pos_connections'))).n, 1);
  assert.equal((await as(db, employee, (tx) => one(tx, 'select count(*)::int n from public.pos_connections'))).n, 0);
  assert.equal((await as(db, outsider, (tx) => one(tx, 'select count(*)::int n from public.pos_connections'))).n, 0);
  await assert.rejects(as(db, owner, (tx) => tx.query("update public.pos_connections set merchant_id = 'X' where id = $1", [conn])), /permission denied/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.pos_connections (org_id, provider, merchant_id) values ($1, 'square', 'M2')", [org])), /permission denied/);
});

test('integration requests: managers of the restaurant only', async () => {
  await as(db, owner, (tx) => tx.query("insert into public.integration_requests (org_id, provider) values ($1, 'toast')", [org]));
  await assert.rejects(as(db, employee, (tx) => tx.query("insert into public.integration_requests (org_id, provider) values ($1, 'clover')", [org])), /row-level security/);
  await assert.rejects(as(db, outsider, (tx) => tx.query("insert into public.integration_requests (org_id, provider) values ($1, 'clover')", [org])), /row-level security/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.integration_requests (org_id, provider, requested_by) values ($1, 'clover', $2)", [org, outsider])), /permission denied/);
  assert.equal((await as(db, outsider, (tx) => one(tx, 'select count(*)::int n from public.integration_requests'))).n, 0);
});

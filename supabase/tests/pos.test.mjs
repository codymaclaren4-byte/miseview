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

test('POS day writes: all-or-nothing, unchanged days untouched, an uploaded file wins', async () => {
  const loc = (await one(db, 'select id from public.locations where org_id = $1', [org])).id;
  const rows = JSON.stringify([{ item_name: 'Burger', item_key: 'burger', menu_item_id: null, quantity: '2', net_sales: '24.00' }]);
  const call = (sha, r = rows) => one(db, "select public.replace_pos_day($1, $2, '2026-11-20', 'square', $3, 'Square · Main', 24, $4::jsonb) as r", [org, loc, sha, r]);
  assert.equal((await call('a'.repeat(64))).r, 'changed');
  assert.equal((await call('a'.repeat(64))).r, 'same');
  assert.equal((await call('b'.repeat(64))).r, 'changed');
  assert.equal((await one(db, "select count(*)::int n from public.sales_imports where org_id = $1 and source = 'square'", [org])).n, 1);
  assert.equal((await one(db, "select count(*)::int n from public.sales_lines where org_id = $1", [org])).n, 1);
  // A broken row aborts the whole day: the previous day's data stays.
  await assert.rejects(call('c'.repeat(64), JSON.stringify([{ item_name: 'X', item_key: 'x', quantity: 'abc', net_sales: '1' }])));
  assert.equal((await one(db, "select file_sha256 from public.sales_imports where org_id = $1 and source = 'square'", [org])).file_sha256, 'b'.repeat(64));
  // A file for that day wins, and dropping POS days for a file's range works.
  await db.query("insert into public.sales_imports (org_id, location_id, file_name, file_sha256, period_start, period_end, row_count, net_sales) values ($1, $2, 'f.csv', $3, '2026-11-19', '2026-11-21', 0, 0)", [org, loc, 'd'.repeat(64)]);
  assert.equal((await call('e'.repeat(64))).r, 'file');
  assert.equal((await one(db, "select count(*)::int n from public.sales_imports where org_id = $1 and source = 'square'", [org])).n, 0);
  // Signed-in users can't call either function.
  await assert.rejects(as(db, owner, (tx) => tx.query("select public.drop_pos_days($1, $2, '2026-11-01', '2026-11-30')", [org, loc])), /permission denied/);
});

test('Toast connections and Toast days are allowed; unknown POS names are not', async () => {
  await db.query("insert into public.pos_connections (org_id, provider, merchant_id) values ($1, 'toast', 'toast-synthetic')", [org]);
  await assert.rejects(db.query("insert into public.pos_connections (org_id, provider, merchant_id) values ($1, 'clover', 'x')", [org]), /check constraint/);
  const loc = (await one(db, 'select id from public.locations where org_id = $1', [org])).id;
  const rows = JSON.stringify([{ item_name: 'Soda', item_key: 'soda', menu_item_id: null, quantity: '1', net_sales: '5.00' }]);
  const r = await one(db, "select public.replace_pos_day($1, $2, '2026-11-25', 'toast', $3, 'Toast · Main', 5, $4::jsonb) as r", [org, loc, 'f'.repeat(64), rows]);
  assert.equal(r.r, 'changed');
  await assert.rejects(one(db, "select public.replace_pos_day($1, $2, '2026-11-25', 'clover', $3, 'x', 0, '[]'::jsonb)", [org, loc, '1'.repeat(64)]), /unknown source/);
  await assert.rejects(db.query("update public.menu_items set source = 'clover' where org_id = $1", [org]).then(async () => {
    await db.query("insert into public.menu_items (org_id, name, name_key, source) values ($1, 'X', 'x', 'clover')", [org]);
  }), /check constraint/);
});

test('a day from the current POS replaces another POS’s synced day at that location (never counted together)', async () => {
  const loc = (await one(db, 'select id from public.locations where org_id = $1', [org])).id;
  const rows = JSON.stringify([{ item_name: 'Soda', item_key: 'soda', menu_item_id: null, quantity: '1', net_sales: '5.00' }]);
  await one(db, "select public.replace_pos_day($1, $2, '2026-11-26', 'square', $3, 'Square', 5, $4::jsonb)", [org, loc, '2'.repeat(64), rows]);
  await one(db, "select public.replace_pos_day($1, $2, '2026-11-26', 'toast', $3, 'Toast', 5, $4::jsonb)", [org, loc, '3'.repeat(64), rows]);
  const r = await db.query("select source from public.sales_imports where org_id = $1 and period_start = '2026-11-26'", [org]);
  assert.deepEqual(r.rows.map((x) => x.source), ['toast']);
  assert.equal((await db.query('select count(*)::int n from public.pos_menu_seen')).rows[0].n, 0);
  await assert.rejects(as(db, owner, (tx) => tx.query('select * from public.pos_menu_seen')), /permission denied/);
});

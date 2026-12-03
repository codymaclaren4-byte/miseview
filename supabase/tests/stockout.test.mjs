// Stock going out (sold to a food truck, moved to another kitchen): access rules and how entries are valued.
// Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, chef, employee, outsider, org, otherOrg, loc, otherLoc, chicken, otherIng, salt;
const one = async (tx, q, p) => (await tx.query(q, p)).rows[0];
const valued = async (who, from = '2026-01-01', to = '2026-12-31') =>
  (await as(db, who, (tx) => tx.query('select * from public.stock_out_valued($1, $2, $3)', [org, from, to]))).rows;

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'out-owner@example.test');
  chef = await createUser(db, 'out-chef@example.test');
  employee = await createUser(db, 'out-emp@example.test');
  outsider = await createUser(db, 'out-other@example.test');
  org = (await as(db, owner, (tx) => one(tx, "select public.create_organization('Out Cafe', 'Main') as id"))).id;
  otherOrg = (await as(db, outsider, (tx) => one(tx, "select public.create_organization('Other Cafe', 'Main') as id"))).id;
  for (const [u, role, t] of [[chef, 'chef', 't-out-chef'], [employee, 'employee', 't-out-emp']]) {
    const email = role === 'chef' ? 'out-chef@example.test' : 'out-emp@example.test';
    await as(db, owner, (tx) => tx.query('insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, $2, $3, $4, $5)', [org, email, role, sha256(t), owner]));
    await as(db, u, (tx) => tx.query('select public.accept_invitation($1)', [t]));
  }
  loc = (await one(db, 'select id from public.locations where org_id = $1', [org])).id;
  otherLoc = (await one(db, 'select id from public.locations where org_id = $1', [otherOrg])).id;
  chicken = (await one(db, "insert into public.ingredients (org_id, name, name_key, dimension, category) values ($1, 'Chicken', 'chicken', 'mass', 'poultry') returning id", [org])).id;
  salt = (await one(db, "insert into public.ingredients (org_id, name, name_key, dimension, category) values ($1, 'Salt', 'salt', 'mass', 'dry_goods') returning id", [org])).id;
  otherIng = (await one(db, "insert into public.ingredients (org_id, name, name_key, dimension, category) values ($1, 'Their chicken', 'their chicken', 'mass', 'poultry') returning id", [otherOrg])).id;
  // Chicken bought at $0.005/g on Nov 2 and $0.006/g on Nov 16 (approved); a pending invoice at $0.009/g never counts.
  const buy = async (date, cpb, status = 'approved') => {
    const inv = (await one(db, 'insert into public.invoices (org_id, location_id, status, invoice_date, approved_at) values ($1, $2, $3, $4, now()) returning id', [org, loc, status, date])).id;
    await db.query("insert into public.invoice_lines (org_id, invoice_id, position, kind, description, ingredient_id, cost_per_base, line_total, category) values ($1, $2, 0, 'product', 'CHICKEN', $3, $4, 100, 'poultry')", [org, inv, chicken, cpb]);
  };
  await buy('2026-11-02', '0.005');
  await buy('2026-11-16', '0.006');
  await buy('2026-11-20', '0.009', 'needs_review');
});

const add = (who, o) => as(db, who, (tx) => tx.query(
  `insert into public.stock_out (org_id, location_id, ingredient_id, out_date, quantity, unit, base_qty, entered_value)
   values ($1, $2, $3, $4, 2, 'pack', $5, $6) returning id`, [o.org ?? org, o.loc ?? loc, o.ing ?? chicken, o.date, o.base ?? '18143.69', o.value ?? null]));

test('owners and chefs record stock going out; employees and other restaurants can’t see or add it', async () => {
  await add(owner, { date: '2026-11-10' });
  await add(chef, { date: '2026-11-17' });
  assert.equal((await valued(owner)).length, 2);
  assert.equal((await as(db, employee, (tx) => tx.query('select * from public.stock_out'))).rows.length, 0);
  await assert.rejects(add(employee, { date: '2026-11-18' }));
  assert.equal((await as(db, outsider, (tx) => tx.query('select * from public.stock_out'))).rows.length, 0);
  assert.equal((await as(db, outsider, (tx) => tx.query('select * from public.stock_out_valued($1, $2, $3)', [org, '2026-01-01', '2026-12-31']))).rows.length, 0);
});

test('an entry can’t point at another restaurant’s location or ingredient', async () => {
  await assert.rejects(add(owner, { date: '2026-11-11', loc: otherLoc }));
  await assert.rejects(add(owner, { date: '2026-11-11', ing: otherIng }));
});

test('valued at the latest approved price on or before its date; nothing guessed', async () => {
  const rows = await valued(owner);
  // 18,143.69 g (2 x 20 lb) x $0.005 on Nov 10 = $90.72; x $0.006 on Nov 17 = $108.86 (the pending $0.009 never counts).
  assert.deepEqual(rows.map((r) => [r.out_date.toISOString?.().slice(0, 10) ?? r.out_date, r.value, r.value_source]),
    [['2026-11-10', '90.72', 'invoice'], ['2026-11-17', '108.86', 'invoice']]);
  await add(owner, { date: '2026-10-01' }); // before any purchase: no price, not guessed
  await add(owner, { date: '2026-11-12', ing: salt, value: '12.50' }); // no invoice price: the value typed in
  const early = (await valued(owner, '2026-10-01', '2026-10-01'))[0];
  assert.equal(early.value, null);
  assert.equal(early.value_source, null);
  const typed = (await valued(owner, '2026-11-12', '2026-11-12'))[0];
  assert.deepEqual([typed.value, typed.value_source], ['12.50', 'entered']);
});

test('removing hides an entry but keeps it; signed-in users can’t hard-delete', async () => {
  const id = (await valued(owner, '2026-11-17', '2026-11-17'))[0].id;
  const del = await as(db, owner, (tx) => tx.query('delete from public.stock_out where id = $1', [id]).then((r) => r.affectedRows, (e) => e));
  assert.ok(del instanceof Error || del === 0);
  await as(db, owner, (tx) => tx.query('update public.stock_out set deleted_at = now() where id = $1', [id]));
  assert.equal((await valued(owner, '2026-11-17', '2026-11-17')).length, 0);
  assert.equal((await one(db, 'select count(*)::int n from public.stock_out where id = $1', [id])).n, 1);
});

test('deleting the restaurant removes its stock-out entries', async () => {
  await as(db, outsider, (tx) => tx.query("insert into public.stock_out (org_id, location_id, ingredient_id, out_date, quantity, unit, base_qty) values ($1, $2, $3, '2026-11-10', 1, 'lb', 453.59)", [otherOrg, otherLoc, otherIng]));
  await as(db, outsider, (tx) => tx.query('delete from public.organizations where id = $1', [otherOrg]));
  assert.equal((await one(db, 'select count(*)::int n from public.stock_out where org_id = $1', [otherOrg])).n, 0);
});

// Supplier credit claims: who can see and record them, and that they can't point at another restaurant's invoices.
// Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, chef, employee, outsider, org, otherOrg, inv, line, otherInv, otherLine, creditInv, supplier;
const one = async (tx, q, p) => (await tx.query(q, p)).rows[0];

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'cl-owner@example.test');
  chef = await createUser(db, 'cl-chef@example.test');
  employee = await createUser(db, 'cl-emp@example.test');
  outsider = await createUser(db, 'cl-other@example.test');
  org = (await as(db, owner, (tx) => one(tx, "select public.create_organization('Claim Cafe', 'Main') as id"))).id;
  otherOrg = (await as(db, outsider, (tx) => one(tx, "select public.create_organization('Other Cafe', 'Main') as id"))).id;
  for (const [u, role, t, email] of [[chef, 'chef', 't-cl-chef', 'cl-chef@example.test'], [employee, 'employee', 't-cl-emp', 'cl-emp@example.test']]) {
    await as(db, owner, (tx) => tx.query('insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, $2, $3, $4, $5)', [org, email, role, sha256(t), owner]));
    await as(db, u, (tx) => tx.query('select public.accept_invitation($1)', [t]));
  }
  const loc = (await one(db, 'select id from public.locations where org_id = $1', [org])).id;
  const otherLoc = (await one(db, 'select id from public.locations where org_id = $1', [otherOrg])).id;
  supplier = (await one(db, "insert into public.suppliers (org_id, name, name_key) values ($1, 'Acme Foods', 'acme foods') returning id", [org])).id;
  const mkInv = async (o, l) => (await one(db, "insert into public.invoices (org_id, location_id, status, invoice_date, approved_at, supplier_name) values ($1, $2, 'approved', '2026-12-01', now(), 'Acme Foods') returning id", [o, l])).id;
  const mkLine = async (o, i) => (await one(db, "insert into public.invoice_lines (org_id, invoice_id, position, kind, description, quantity, unit_price, line_total, category) values ($1, $2, 0, 'product', 'CHICKEN', 2, 40, 85, 'poultry') returning id", [o, i])).id;
  inv = await mkInv(org, loc); line = await mkLine(org, inv);
  creditInv = await mkInv(org, loc);
  otherInv = await mkInv(otherOrg, otherLoc); otherLine = await mkLine(otherOrg, otherInv);
});

const add = (who, o = {}) => as(db, who, (tx) => tx.query(
  `insert into public.supplier_claims (org_id, invoice_id, invoice_line_id, detection_key, kind, amount, detail, status, requested_at)
   values ($1, $2, $3, $4, 'line_math', 5, 'Line total is $85.00 but 2 × $40.00 = $80.00', $5, $6) returning id`,
  [o.org ?? org, o.inv ?? inv, o.line === undefined ? line : o.line, o.key ?? `math:${Math.random()}`, o.status ?? 'open', o.requested ?? null]));

test('owners and chefs record claims; employees and other restaurants can’t see or add them', async () => {
  await add(owner, { key: 'math:a' });
  await add(chef, { key: 'math:b' });
  assert.equal((await as(db, owner, (tx) => tx.query('select * from public.supplier_claims'))).rows.length, 2);
  assert.equal((await as(db, employee, (tx) => tx.query('select * from public.supplier_claims'))).rows.length, 0);
  await assert.rejects(add(employee, { key: 'math:c' }));
  assert.equal((await as(db, outsider, (tx) => tx.query('select * from public.supplier_claims'))).rows.length, 0);
});

test('a claim can’t point at another restaurant’s invoice, line or credit invoice', async () => {
  await assert.rejects(add(owner, { key: 'cross:1', inv: otherInv, line: null }));
  await assert.rejects(add(owner, { key: 'cross:2', line: otherLine }));
  await assert.rejects(add(outsider, { key: 'cross:3', org: otherOrg, inv: otherInv, line: line }));   // line from Claim Cafe
  const id = (await add(owner, { key: 'cross:4', status: 'requested', requested: '2026-12-02' })).rows[0].id;
  await assert.rejects(as(db, owner, (tx) => tx.query("update public.supplier_claims set status = 'credited', credited_amount = 5, credit_invoice_id = $2 where id = $1", [id, otherInv])));
  await as(db, owner, (tx) => tx.query("update public.supplier_claims set status = 'credited', credited_amount = 5, credit_invoice_id = $2, resolved_at = now() where id = $1", [id, creditInv]));
});

test('one claim per problem; never hard-deleted; credited needs an amount', async () => {
  await assert.rejects(add(owner, { key: 'math:a' }));
  const id = (await one(db, "select id from public.supplier_claims where detection_key = 'math:b'")).id;
  const del = await as(db, owner, (tx) => tx.query('delete from public.supplier_claims where id = $1', [id]).then((r) => r.affectedRows, (e) => e));
  assert.ok(del instanceof Error || del === 0);
  assert.equal((await one(db, 'select count(*)::int n from public.supplier_claims where id = $1', [id])).n, 1);
  await assert.rejects(as(db, owner, (tx) => tx.query("update public.supplier_claims set status = 'credited', requested_at = now() where id = $1", [id])));
  await assert.rejects(as(db, owner, (tx) => tx.query("update public.supplier_claims set amount = -1 where id = $1", [id])));
});

test('the supplier’s claims email can be set by the team, and must look like an email', async () => {
  await as(db, chef, (tx) => tx.query("update public.suppliers set claims_email = 'credits@acme.example' where id = $1", [supplier]));
  assert.equal((await one(db, 'select claims_email from public.suppliers where id = $1', [supplier])).claims_email, 'credits@acme.example');
  await assert.rejects(as(db, owner, (tx) => tx.query("update public.suppliers set claims_email = 'not an email' where id = $1", [supplier])));
  const r = await as(db, outsider, (tx) => tx.query("update public.suppliers set claims_email = 'x@y.example' where id = $1", [supplier]));
  assert.equal(r.affectedRows ?? 0, 0);
});

test('a credit line must be on the credit invoice and belong to the same restaurant', async () => {
  const cl = (await one(db, "insert into public.invoice_lines (org_id, invoice_id, position, kind, description, line_total, category) values ($1, $2, 0, 'credit', 'CREDIT', -5, 'other') returning id", [org, creditInv])).id;
  const id = (await add(owner, { key: 'credit:line', status: 'requested', requested: '2026-12-02' })).rows[0].id;
  await assert.rejects(as(db, owner, (tx) => tx.query("update public.supplier_claims set status = 'credited', credited_amount = 5, credit_invoice_id = $2, credit_line_id = $3 where id = $1", [id, creditInv, otherLine])));
  await assert.rejects(as(db, owner, (tx) => tx.query("update public.supplier_claims set status = 'credited', credited_amount = 5, credit_invoice_id = $2, credit_line_id = $3 where id = $1", [id, inv, cl])));
  await as(db, owner, (tx) => tx.query("update public.supplier_claims set status = 'credited', credited_amount = 5, credit_invoice_id = $2, credit_line_id = $3 where id = $1", [id, creditInv, cl]));
});

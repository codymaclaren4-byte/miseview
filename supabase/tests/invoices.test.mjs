// Invoices: tenant isolation, role limits, review/approval rules, storage access, quotas.
// Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, chef, employee, outsider, org, otherOrg, loc, otherLoc;
const rows = async (tx, sql, params) => (await tx.query(sql, params)).rows;
const one = async (tx, sql, params) => (await rows(tx, sql, params))[0];

async function invite(db, inviter, orgId, email, role, userId) {
  const token = `tok-${email}`;
  await as(db, inviter, (tx) => tx.query(
    'insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, $2, $3, $4, $5)',
    [orgId, email, role, sha256(token), inviter]));
  await as(db, userId, (tx) => tx.query('select public.accept_invitation($1)', [token]));
}

async function newInvoice(who, orgId, locId) {
  return as(db, who, async (tx) => (await one(tx,
    "insert into public.invoices (org_id, location_id, uploaded_by, status) values ($1, $2, $3, 'uploading') returning id",
    [orgId, locId, who])).id);
}

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'owner@example.test');
  chef = await createUser(db, 'chef@example.test');
  employee = await createUser(db, 'emp@example.test');
  outsider = await createUser(db, 'out@example.test');
  org = await as(db, owner, async (tx) => (await one(tx, "select public.create_organization('Inv Bistro', 'Main') as id")).id);
  otherOrg = await as(db, outsider, async (tx) => (await one(tx, "select public.create_organization('Other', 'Main') as id")).id);
  // A paying restaurant (new ones start without access until the card-required trial begins in Stripe).
  await db.query("update public.subscriptions set status = 'active' where org_id = $1", [org]);
  loc = (await one(db, 'select id from public.locations where org_id = $1', [org])).id;
  otherLoc = (await one(db, 'select id from public.locations where org_id = $1', [otherOrg])).id;
  await invite(db, owner, org, 'chef@example.test', 'chef', chef);
  await invite(db, owner, org, 'emp@example.test', 'employee', employee);
});

test('owner and chef can start an invoice upload; employee cannot', async () => {
  assert.ok(await newInvoice(owner, org, loc));
  assert.ok(await newInvoice(chef, org, loc));
  await assert.rejects(newInvoice(employee, org, loc), /row-level security/);
});

test('cannot create invoices in another org or with another org\'s location', async () => {
  await assert.rejects(newInvoice(outsider, org, loc), /row-level security/);
  await assert.rejects(newInvoice(owner, org, otherLoc), /row-level security/);
});

test('cannot insert an invoice that skips review (e.g. status approved) or forge uploader', async () => {
  await assert.rejects(as(db, owner, (tx) => tx.query(
    "insert into public.invoices (org_id, location_id, uploaded_by, status) values ($1, $2, $3, 'approved')", [org, loc, owner])), /row-level security/);
  await assert.rejects(as(db, owner, (tx) => tx.query(
    "insert into public.invoices (org_id, location_id, uploaded_by, status) values ($1, $2, $3, 'uploading')", [org, loc, chef])), /row-level security/);
  await assert.rejects(as(db, owner, (tx) => tx.query(
    "insert into public.invoices (org_id, location_id, uploaded_by, status, total) values ($1, $2, $3, 'uploading', 10)", [org, loc, owner])), /permission denied/);
});

test('isolation: outsiders and employees see no invoices, lines, files or usage', async () => {
  const inv = await newInvoice(owner, org, loc);
  await db.query("insert into public.invoice_lines (org_id, invoice_id, position, kind, description) values ($1, $2, 0, 'product', 'Synthetic flour')", [org, inv]);
  await db.query("insert into public.invoice_files (org_id, invoice_id, storage_path, content_type, bytes, sha256, position) values ($1, $2, $3, 'image/png', 10, $4, 0)",
    [org, inv, `${org}/${inv}/0.png`, sha256('f1')]);
  await db.query("insert into public.ai_usage (org_id, feature, pages) values ($1, 'invoice', 1)", [org]);
  for (const who of [outsider, employee]) {
    await as(db, who, async (tx) => {
      for (const t of ['invoices', 'invoice_lines', 'invoice_files', 'ai_usage', 'suppliers']) {
        assert.equal((await one(tx, `select count(*)::int n from public.${t} where org_id = $1`, [org])).n, 0, `${t} visible`);
      }
    });
  }
  await as(db, chef, async (tx) => {
    assert.ok((await one(tx, 'select count(*)::int n from public.invoice_lines where org_id = $1', [org])).n >= 1);
    // chefs don't see AI cost data
    assert.equal((await one(tx, 'select count(*)::int n from public.ai_usage where org_id = $1', [org])).n, 0);
  });
});

test('users cannot write extraction results, files or usage directly', async () => {
  const inv = await newInvoice(owner, org, loc);
  await assert.rejects(as(db, owner, (tx) => tx.query(
    "insert into public.invoice_lines (org_id, invoice_id, position, kind, description) values ($1, $2, 0, 'product', 'x')", [org, inv])),
    /permission denied|row-level security/, 'no lines before the invoice is under review');
  await assert.rejects(as(db, owner, (tx) => tx.query(
    "insert into public.ai_usage (org_id, feature, pages) values ($1, 'invoice', -100)", [org])), /permission denied/);
  await assert.rejects(as(db, owner, (tx) => tx.query(
    "update public.invoices set status = 'needs_review' where id = $1", [inv])), /permission denied/);
});

test('review: edits allowed only while needs_review; edits are marked; approval locks it', async () => {
  const inv = await newInvoice(owner, org, loc);
  await db.query("update public.invoices set status = 'needs_review', total = 10.00 where id = $1", [inv]);
  const line = (await one(db, "insert into public.invoice_lines (org_id, invoice_id, position, kind, description, unit_price) values ($1, $2, 0, 'product', 'Synthetic butter', 3.10) returning id", [org, inv])).id;

  await as(db, chef, (tx) => tx.query('update public.invoice_lines set unit_price = 3.15 where id = $1', [line]));
  const l = await one(db, 'select unit_price::text, edited from public.invoice_lines where id = $1', [line]);
  assert.deepEqual(l, { unit_price: '3.1500', edited: true });

  await as(db, chef, (tx) => tx.query('update public.invoices set total = 10.05 where id = $1', [inv]));
  await as(db, chef, (tx) => tx.query('select public.approve_invoice($1)', [inv]));
  const after = await one(db, 'select status, reviewed_by, approved_at is not null as ok from public.invoices where id = $1', [inv]);
  assert.deepEqual(after, { status: 'approved', reviewed_by: chef, ok: true });

  const u1 = await as(db, owner, (tx) => tx.query('update public.invoice_lines set unit_price = 99 where id = $1', [line]));
  assert.equal(u1.affectedRows, 0, 'approved lines must be locked');
  const u2 = await as(db, owner, (tx) => tx.query('update public.invoices set total = 99 where id = $1', [inv]));
  assert.equal(u2.affectedRows, 0, 'approved header must be locked');
  await assert.rejects(as(db, owner, (tx) => tx.query('select public.approve_invoice($1)', [inv])), /waiting for review/);
});

test('approval: outsiders and employees cannot approve', async () => {
  const inv = await newInvoice(owner, org, loc);
  await db.query("update public.invoices set status = 'needs_review' where id = $1", [inv]);
  await assert.rejects(as(db, outsider, (tx) => tx.query('select public.approve_invoice($1)', [inv])), /not found/);
  await assert.rejects(as(db, employee, (tx) => tx.query('select public.approve_invoice($1)', [inv])), /not found/);
});

test('only owners/managers can delete invoices', async () => {
  const inv = await newInvoice(owner, org, loc);
  const byChef = await as(db, chef, (tx) => tx.query('delete from public.invoices where id = $1', [inv]));
  assert.equal(byChef.affectedRows, 0);
  const byOwner = await as(db, owner, (tx) => tx.query('delete from public.invoices where id = $1', [inv]));
  assert.equal(byOwner.affectedRows, 1);
});

test('storage: upload only into your own uploading invoice folder', async () => {
  const inv = await newInvoice(chef, org, loc);
  const put = (who, name) => as(db, who, (tx) => tx.query("insert into storage.objects (bucket_id, name) values ('invoices', $1)", [name]));
  await put(chef, `${org}/${inv}/0.jpg`);
  await assert.rejects(put(owner, `${org}/${inv}/1.jpg`), /row-level security/, 'only the uploader');
  await assert.rejects(put(outsider, `${org}/${inv}/2.jpg`), /row-level security/);
  await assert.rejects(put(chef, `${org}/${inv}/evil.html`), /row-level security/, 'file name pattern');
  await assert.rejects(put(chef, `${org}/${inv}/../x/0.jpg`), /row-level security/);
  await assert.rejects(put(chef, `not-a-uuid/${inv}/0.jpg`), /row-level security/);
  await db.query("update public.invoices set status = 'queued' where id = $1", [inv]);
  await assert.rejects(put(chef, `${org}/${inv}/3.jpg`), /row-level security/, 'no uploads after submit');

  const seen = async (who) => (await as(db, who, (tx) => tx.query("select name from storage.objects where bucket_id = 'invoices'"))).rows.length;
  assert.equal(await seen(outsider), 0);
  assert.equal(await seen(employee), 0);
  assert.ok((await seen(owner)) >= 1);
});

test('monthly allowance: plan pages x billed locations (not locations a customer adds), minus usage this month', async () => {
  const a = await as(db, 'service', async (tx) => one(tx, "select * from public.ai_allowance($1, 'invoice')", [org]));
  assert.equal(a.allowed, 600);
  assert.ok(a.used >= 1);
  // Adding locations doesn't raise the allowance; only the billed quantity (set by the server from Stripe) does.
  await as(db, owner, (tx) => tx.query("insert into public.locations (org_id, name) values ($1, 'Second')", [org]));
  assert.equal((await as(db, 'service', async (tx) => one(tx, "select * from public.ai_allowance($1, 'invoice')", [org]))).allowed, 600);
  await db.query('update public.subscriptions set quantity = 2 where org_id = $1', [org]);
  const b = await as(db, 'service', async (tx) => one(tx, "select * from public.ai_allowance($1, 'invoice')", [org]));
  assert.equal(b.allowed, 1200);
  await assert.rejects(as(db, owner, (tx) => tx.query('update public.subscriptions set quantity = 50 where org_id = $1', [org])), /permission denied/);
  await assert.rejects(as(db, owner, (tx) => tx.query("select * from public.ai_allowance($1, 'invoice')", [org])), /permission denied/);
  // Every AI feature has a non-zero allowance on the standard plan.
  for (const f of ['recipe', 'advisor']) {
    const x = await as(db, 'service', async (tx) => one(tx, 'select * from public.ai_allowance($1, $2)', [org, f]));
    assert.ok(x.allowed > 0, `${f} allowance is ${x.allowed}`);
  }
});

test('AI usage is reserved before a call and can never overshoot the allowance', async () => {
  const before = await as(db, 'service', async (tx) => one(tx, "select * from public.ai_allowance($1, 'advisor')", [org]));
  const left = before.allowed - before.used;
  // Reserve everything that's left, then one more is refused.
  const id = (await as(db, 'service', async (tx) => one(tx, "select public.ai_reserve($1, 'advisor', $2) as id", [org, left]))).id;
  assert.ok(id);
  assert.equal((await as(db, 'service', async (tx) => one(tx, "select public.ai_reserve($1, 'advisor', 1) as id", [org]))).id, null);
  await as(db, 'service', (tx) => tx.query("select public.ai_settle($1, 100, 50, 0.0123, 'test-model')", [id]));
  assert.deepEqual(await one(db, 'select pages, input_tokens::int, cost_usd::text, model from public.ai_usage where id = $1', [id]), { pages: left, input_tokens: 100, cost_usd: '0.012300', model: 'test-model' });
  await assert.rejects(as(db, owner, (tx) => tx.query("select public.ai_reserve($1, 'advisor', 1)", [org])), /permission denied/);
  await db.query('delete from public.ai_usage where id = $1', [id]);
});

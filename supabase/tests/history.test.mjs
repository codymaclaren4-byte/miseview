// Invoice history: manual line edits, reopening, and the spending summary math. Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, chef, outsider, org, loc;
const one = async (tx, sql, p) => (await tx.query(sql, p)).rows[0];

async function invoice({ status = 'approved', date = '2026-10-15', total = null, tax = null, supplier = 'Synthetic Dairy' } = {}) {
  const id = (await one(db, `insert into public.invoices (org_id, location_id, uploaded_by, status, invoice_date, total, tax, supplier_name)
    values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`, [org, loc, owner, status, date, total, tax, supplier])).id;
  return id;
}
async function addLine(inv, { kind = 'product', category = 'dairy', total, pos = 0 }) {
  await db.query(`insert into public.invoice_lines (org_id, invoice_id, position, kind, description, line_total, category)
    values ($1, $2, $3, $4, 'synthetic item', $5, $6)`, [org, inv, pos, kind, total, category]);
}

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'owner@example.test');
  chef = await createUser(db, 'chef@example.test');
  outsider = await createUser(db, 'out@example.test');
  org = (await as(db, owner, (tx) => one(tx, "select public.create_organization('History Cafe', 'Main') as id"))).id;
  await as(db, outsider, (tx) => tx.query("select public.create_organization('Other', 'Main')"));
  loc = (await one(db, 'select id from public.locations where org_id = $1', [org])).id;
  await as(db, owner, (tx) => tx.query(
    "insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'chef@example.test', 'chef', $2, $3)", [org, sha256('t-chef'), owner]));
  await as(db, chef, (tx) => tx.query('select public.accept_invitation($1)', ['t-chef']));
});

test('reviewers can add, categorize and delete lines only while under review', async () => {
  const inv = await invoice({ status: 'needs_review' });
  const added = await as(db, chef, (tx) => one(tx,
    "insert into public.invoice_lines (org_id, invoice_id, position, kind, description, line_total, category) values ($1, $2, 5, 'product', 'Missed line', 12.50, 'produce') returning id, edited, confidence", [org, inv]));
  assert.deepEqual([added.edited, added.confidence], [true, 'high']);
  await as(db, chef, (tx) => tx.query("update public.invoice_lines set category = 'bakery' where id = $1", [added.id]));
  assert.equal((await one(db, 'select category from public.invoice_lines where id = $1', [added.id])).category, 'bakery');
  await assert.rejects(as(db, chef, (tx) => tx.query("update public.invoice_lines set category = 'gold' where id = $1", [added.id])), /check constraint/);
  const del = await as(db, chef, (tx) => tx.query('delete from public.invoice_lines where id = $1', [added.id]));
  assert.equal(del.affectedRows, 1);

  await db.query("update public.invoices set status = 'approved' where id = $1", [inv]);
  await assert.rejects(as(db, chef, (tx) => tx.query(
    "insert into public.invoice_lines (org_id, invoice_id, position, kind, description) values ($1, $2, 6, 'product', 'late')", [org, inv])), /row-level security/);
});

test('equipment (pots, pans) is a valid category for invoice lines and ingredients', async () => {
  const inv = await invoice({ status: 'needs_review' });
  const added = await as(db, chef, (tx) => one(tx,
    "insert into public.invoice_lines (org_id, invoice_id, position, kind, description, line_total, category) values ($1, $2, 7, 'product', '12QT STOCK POT', 64.99, 'equipment') returning id, category", [org, inv]));
  assert.equal(added.category, 'equipment');
  await as(db, chef, (tx) => tx.query("update public.invoice_lines set category = 'dry_goods' where id = $1", [added.id]));
  await as(db, chef, (tx) => tx.query("update public.invoice_lines set category = 'equipment' where id = $1", [added.id]));
  const ing = await as(db, chef, (tx) => one(tx,
    "insert into public.ingredients (org_id, name, name_key, dimension, category, not_food) values ($1, 'Sheet pan liners', 'sheet pan liners', 'count', 'equipment', true) returning category", [org]));
  assert.equal(ing.category, 'equipment');
  await assert.rejects(as(db, chef, (tx) => tx.query(
    "insert into public.ingredients (org_id, name, name_key, dimension, category) values ($1, 'Bad', 'bad', 'count', 'pots')", [org])), /check constraint/);
});

test('lines cannot be added to another org\'s invoice', async () => {
  const inv = await invoice({ status: 'needs_review' });
  await assert.rejects(as(db, outsider, (tx) => tx.query(
    "insert into public.invoice_lines (org_id, invoice_id, position, kind, description) values ($1, $2, 0, 'product', 'x')", [org, inv])), /row-level security/);
});

test('people\'s line changes are audited; server extraction writes are not', async () => {
  const inv = await invoice({ status: 'needs_review' });
  await addLine(inv, { total: 5 }); // server-side (no auth.uid)
  const before = (await one(db, "select count(*)::int n from public.audit_log where entity_type = 'invoice_lines'")).n;
  await as(db, chef, (tx) => tx.query('update public.invoice_lines set line_total = 6 where invoice_id = $1', [inv]));
  const after = (await one(db, "select count(*)::int n from public.audit_log where entity_type = 'invoice_lines'")).n;
  assert.equal(after - before, 1);
});

test('owners/managers can reopen an approved invoice; chefs cannot', async () => {
  const inv = await invoice({ status: 'approved' });
  await assert.rejects(as(db, chef, (tx) => tx.query('select public.reopen_invoice($1)', [inv])), /not found/);
  await as(db, owner, (tx) => tx.query('select public.reopen_invoice($1)', [inv]));
  const r = await one(db, 'select status, approved_at from public.invoices where id = $1', [inv]);
  assert.deepEqual(r, { status: 'needs_review', approved_at: null });
  await assert.rejects(as(db, owner, (tx) => tx.query('select public.reopen_invoice($1)', [inv])), /Only approved/);
});

test('spending by month: exact totals, suppliers, categories, un-itemized tax kept visible', async () => {
  // November: dairy invoice 100.00 lines + 7.00 footer tax = 107.00 total; bakery invoice 51.00 + 228.00
  const a = await invoice({ date: '2026-11-03', total: '107.00', tax: '7.00', supplier: 'Synthetic Dairy' });
  await addLine(a, { total: '60.10', category: 'dairy' });
  await addLine(a, { total: '39.90', category: 'dairy', pos: 1 });
  const b = await invoice({ date: '2026-11-28', total: '279.00', supplier: 'Synthetic Bakery' });
  await addLine(b, { total: '51.00', category: 'bakery' });
  await addLine(b, { total: '228.00', category: 'bakery', pos: 1 });
  // A credit and a fee in December
  const c = await invoice({ date: '2026-12-01', total: '90.20', supplier: 'Synthetic Bakery' });
  await addLine(c, { total: '0.10', category: 'bakery' });
  await addLine(c, { total: '0.10', category: 'bakery', pos: 1 });
  await addLine(c, { kind: 'credit', total: '-10.00', category: 'bakery', pos: 2 });
  await addLine(c, { kind: 'fee', total: '100.00', pos: 3 });
  // Not counted: unreviewed, undated, other org
  const d = await invoice({ status: 'needs_review', date: '2026-11-10', total: '999.99' });
  await addLine(d, { total: '999.99' });
  await invoice({ status: 'approved', date: null, total: '55.55' });

  const rows = (await as(db, owner, (tx) => tx.query("select * from public.spending_by_month($1, '2026-11-01', '2026-12-31')", [org]))).rows;
  const get = (m, k, key) => rows.find((r) => r.month.toISOString().startsWith(m) && r.group_kind === k && r.group_key === key);
  assert.equal(get('2026-11', 'total', 'total').amount, '386.00');
  assert.equal(get('2026-11', 'total', 'total').invoice_count, 2);
  assert.equal(get('2026-11', 'category', 'dairy').amount, '100.00');
  assert.equal(get('2026-11', 'category', 'bakery').amount, '279.00');
  assert.equal(get('2026-11', 'category', 'unitemized').amount, '7.00');
  assert.equal(rows.filter((r) => r.month.toISOString().startsWith('2026-11') && r.group_kind === 'supplier').length, 2);
  // Categories always add up to the total
  const nov = rows.filter((r) => r.month.toISOString().startsWith('2026-11') && r.group_kind === 'category');
  const sumCents = nov.reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0);
  assert.equal(sumCents, 38600);
  assert.equal(get('2026-12', 'total', 'total').amount, '90.20');
  assert.equal(get('2026-12', 'category', 'fee').amount, '100.00');
  assert.equal(get('2026-12', 'category', 'bakery').amount, '-9.80');

  const ex = (await as(db, owner, (tx) => tx.query('select * from public.spending_exclusions($1)', [org]))).rows;
  assert.ok(ex.find((r) => r.reason === 'needs_review').invoice_count >= 1);
  assert.equal(ex.find((r) => r.reason === 'undated').invoice_count, 1);
  assert.equal(ex.find((r) => r.reason === 'undated').amount, '55.55');

  const leak = (await as(db, outsider, (tx) => tx.query("select * from public.spending_by_month($1, '2026-01-01', '2026-12-31')", [org]))).rows;
  assert.deepEqual(leak, []);
  const empChef = (await as(db, chef, (tx) => tx.query("select * from public.spending_by_month($1, '2026-11-01', '2026-11-30')", [org]))).rows;
  assert.ok(empChef.length > 0, 'chefs (purchasing access) can see spending');
});

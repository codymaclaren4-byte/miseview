// Event invoices (private events, catering, buyouts): who can see and change them, and how they reach sales.
// Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, manager, chef, employee, outsider, org, otherOrg, loc, loc2, otherLoc;
const one = async (tx, q, p) => (await tx.query(q, p)).rows[0];
const rows = async (who, q, p) => (await as(db, who, (tx) => tx.query(q, p))).rows;
const day = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v);

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'ev-owner@example.test');
  manager = await createUser(db, 'ev-mgr@example.test');
  chef = await createUser(db, 'ev-chef@example.test');
  employee = await createUser(db, 'ev-emp@example.test');
  outsider = await createUser(db, 'ev-other@example.test');
  org = (await as(db, owner, (tx) => one(tx, "select public.create_organization('Event Bistro', 'Main') as id"))).id;
  otherOrg = (await as(db, outsider, (tx) => one(tx, "select public.create_organization('Other Bistro', 'Main') as id"))).id;
  for (const [u, role, email] of [[manager, 'manager', 'ev-mgr@example.test'], [chef, 'chef', 'ev-chef@example.test'], [employee, 'employee', 'ev-emp@example.test']]) {
    const t = `t-ev-${role}`;
    await as(db, owner, (tx) => tx.query('insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, $2, $3, $4, $5)', [org, email, role, sha256(t), owner]));
    await as(db, u, (tx) => tx.query('select public.accept_invitation($1)', [t]));
  }
  loc = (await one(db, 'select id from public.locations where org_id = $1', [org])).id;
  loc2 = (await one(db, "insert into public.locations (org_id, name) values ($1, 'Patio') returning id", [org])).id;
  otherLoc = (await one(db, 'select id from public.locations where org_id = $1', [otherOrg])).id;
});

const newInvoice = (who, o = {}) => as(db, who, (tx) => one(tx,
  `insert into public.event_invoices (org_id, location_id, invoice_number, customer_name, event_name, event_date, issue_date, due_date,
     subtotal, discount_amount, service_amount, total, created_by)
   values ($1, $2, $3, 'Sample Customer (synthetic)', 'Rehearsal dinner', $4, '2026-11-01', '2026-11-15', 3750, 150, 720, 4813.94, $5) returning id`,
  [o.org ?? org, o.loc ?? loc, o.number ?? `T-${Math.random().toString(36).slice(2, 8)}`, o.date ?? '2026-11-12', who]));
const addLines = (who, inv, o = {}) => as(db, who, (tx) => tx.query(
  `insert into public.event_invoice_lines (org_id, invoice_id, position, description, quantity, unit_price, per_person, category, taxable, amount, net_amount) values
   ($1, $2, 0, 'Three-course dinner', 40, 65, true, 'food', true, 2600, 2496),
   ($1, $2, 1, 'Bar package', 1, 850, false, 'alcohol', true, 850, 816),
   ($1, $2, 2, 'Private room fee', 1, 300, false, 'not_sales', false, 300, 288)`, [o.org ?? org, inv]));
const post = (who, inv) => as(db, who, (tx) => one(tx, 'select public.post_event_sales($1) as r', [inv])).then((x) => x.r);
const setStatus = (inv, status) => as(db, owner, (tx) => tx.query('update public.event_invoices set status = $2, sent_at = now() where id = $1', [inv, status]));
const eventSales = (inv) => one(db, "select count(*)::int n, coalesce(sum(l.net_sales), 0)::text net from public.sales_lines l join public.sales_imports i on i.id = l.import_id where i.event_invoice_id = $1", [inv]);

test('owners and managers create event invoices; chefs, employees and other restaurants can’t see or add them', async () => {
  const a = (await newInvoice(owner)).id;
  await newInvoice(manager);
  await addLines(owner, a);
  assert.equal((await rows(owner, 'select id from public.event_invoices')).length, 2);
  assert.equal((await rows(manager, 'select id from public.event_invoice_lines')).length, 3);
  for (const who of [chef, employee, outsider]) {
    assert.equal((await rows(who, 'select id from public.event_invoices')).length, 0);
    assert.equal((await rows(who, 'select id from public.event_invoice_lines')).length, 0);
    assert.equal((await rows(who, 'select id from public.event_invoice_payments')).length, 0);
  }
  await assert.rejects(newInvoice(chef));
  await assert.rejects(newInvoice(employee));
  await assert.rejects(newInvoice(outsider)); // outsider into this restaurant
});

test('nothing can point across restaurants', async () => {
  await assert.rejects(newInvoice(owner, { loc: otherLoc }));                     // other restaurant's location
  await assert.rejects(newInvoice(outsider, { org: otherOrg, loc }));             // their invoice at our location
  const theirs = (await newInvoice(outsider, { org: otherOrg, loc: otherLoc })).id;
  const ours = (await newInvoice(owner)).id;
  await assert.rejects(addLines(owner, theirs));                                  // lines onto their invoice
  await assert.rejects(addLines(outsider, ours, { org: otherOrg }));              // their org id on our invoice
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.event_invoice_payments (org_id, invoice_id, paid_on, amount, method) values ($1, $2, '2026-11-02', 10, 'cash')", [org, theirs])));
  await assert.rejects(post(outsider, ours));
  await assert.rejects(post(owner, theirs));
  const upd = await as(db, outsider, (tx) => tx.query("update public.event_invoices set customer_name = 'x' where id = $1", [ours]));
  assert.equal(upd.affectedRows, 0);
});

test('a draft never counts in sales; once sent it counts on the event date by category', async () => {
  const inv = (await newInvoice(owner, { date: '2026-11-12' })).id;
  await addLines(owner, inv);
  assert.equal(await post(owner, inv), 'removed');
  assert.equal((await eventSales(inv)).n, 0);
  await setStatus(inv, 'sent');
  assert.equal(await post(manager, inv), 'posted');
  // Food 2,496 / bar 816 / not sales: room fee 288 + service charge 720. Tax and gratuity are never sales.
  const lines = await rows(owner, "select category, net_sales::text, sale_date, menu_item_id from public.sales_lines where item_key like $1 order by category", [`event:${inv}:%`]);
  assert.deepEqual(lines.map((l) => [l.category, l.net_sales, day(l.sale_date), l.menu_item_id]),
    [['alcohol', '816.00', '2026-11-12', null], ['food', '2496.00', '2026-11-12', null], ['not_sales', '1008.00', '2026-11-12', null]]);
  const month = (await rows(owner, "select * from public.sales_by_month($1, '2026-11-01', '2026-11-30')", [org]))[0];
  assert.deepEqual([month.food_sales, month.alcohol_sales, month.not_sales], ['2496.00', '816.00', '1008.00']);
  const byItem = await rows(owner, "select sales_category, net_sales from public.sales_by_item($1, '2026-11-12', '2026-11-12') where item_key like 'event:%' order by sales_category", [org]);
  assert.deepEqual(byItem.map((r) => r.sales_category), ['alcohol', 'food', 'not_sales']);
  // Not offered on the Sales page as "match to your menu", and never matched automatically.
  assert.equal((await rows(owner, "select * from public.sales_by_item($1, null, null, null, true) where item_key like 'event:%'", [org])).length, 0);
  await one(db, "insert into public.menu_items (org_id, name, name_key) values ($1, 'Event', $2) returning id", [org, `event:${inv}:food`]).catch(() => null);
  await as(db, 'service', (tx) => tx.query('select public.match_sales_to_menu($1)', [org]));
  assert.equal((await one(db, "select count(*)::int n from public.sales_lines where item_key like 'event:%' and menu_item_id is not null")).n, 0);
  // Posting again replaces, never doubles.
  assert.equal(await post(owner, inv), 'posted');
  assert.equal((await eventSales(inv)).n, 3);
  assert.equal((await eventSales(inv)).net, '4320.00');
});

test('chefs and employees can’t post sales; sales rows from events can’t be deleted on the Sales page', async () => {
  const inv = (await newInvoice(owner)).id;
  await addLines(owner, inv);
  await setStatus(inv, 'sent');
  await assert.rejects(post(chef, inv));
  await assert.rejects(post(employee, inv));
  await post(owner, inv);
  const del = await as(db, owner, (tx) => tx.query("delete from public.sales_imports where event_invoice_id = $1", [inv]));
  assert.equal(del.affectedRows, 0);
  assert.equal((await eventSales(inv)).n, 3);
});

test('POS syncs and file imports never remove event sales for the same day', async () => {
  const inv = (await newInvoice(owner, { date: '2026-11-20' })).id;
  await addLines(owner, inv);
  await setStatus(inv, 'sent');
  await post(owner, inv);
  const r = [{ item_name: 'Burger', item_key: 'burger', menu_item_id: null, quantity: 2, net_sales: 24 }];
  await as(db, 'service', (tx) => tx.query("select public.replace_pos_day($1, $2, '2026-11-20', 'square', $3, 'Square', 24, $4::jsonb)", [org, loc, '1'.repeat(64), JSON.stringify(r)]));
  await as(db, 'service', (tx) => tx.query("select public.replace_pos_day($1, $2, '2026-11-20', 'square', $3, 'Square', 0, '[]'::jsonb)", [org, loc, '2'.repeat(64)]));
  await as(db, 'service', (tx) => tx.query("select public.drop_pos_days($1, $2, '2026-11-01', '2026-11-30')", [org, loc]));
  assert.equal((await eventSales(inv)).n, 3);
});

test('voiding takes the sales out, records the change for frozen weeks, and makes the invoice final', async () => {
  const inv = (await newInvoice(owner, { date: '2026-11-05' })).id;
  await addLines(owner, inv);
  await setStatus(inv, 'sent');
  await post(owner, inv);
  // Moving the event to another location and date re-posts there; both days are marked as changed.
  await as(db, owner, (tx) => tx.query("update public.event_invoices set location_id = $2, event_date = '2026-11-06' where id = $1", [inv, loc2]));
  await post(owner, inv);
  const moved = await one(db, 'select location_id, period_start from public.sales_imports where event_invoice_id = $1', [inv]);
  assert.deepEqual([moved.location_id, day(moved.period_start)], [loc2, '2026-11-06']);
  await assert.rejects(as(db, owner, (tx) => tx.query("update public.event_invoices set status = 'void', voided_at = now() where id = $1", [inv]))); // reason required
  await as(db, owner, (tx) => tx.query("update public.event_invoices set status = 'void', voided_at = now(), void_reason = 'Event cancelled' where id = $1", [inv]));
  assert.equal(await post(owner, inv), 'removed');
  assert.equal((await eventSales(inv)).n, 0);
  const changes = await rows(owner, 'select location_id, sale_date from public.event_sales_changes where org_id = $1 and sale_date between $2 and $3 order by changed_at', [org, '2026-11-05', '2026-11-06']);
  assert.ok(changes.some((c) => day(c.sale_date) === '2026-11-05' && c.location_id === loc));
  assert.ok(changes.filter((c) => day(c.sale_date) === '2026-11-06' && c.location_id === loc2).length >= 2); // posted, then removed
  assert.equal((await rows(outsider, 'select * from public.event_sales_changes')).length, 0);
  assert.equal((await rows(chef, 'select * from public.event_sales_changes')).length, 0);
  // Final: no edits, no un-voiding, no new lines or payments.
  await assert.rejects(as(db, owner, (tx) => tx.query("update public.event_invoices set customer_name = 'Changed' where id = $1", [inv])), /void invoice/);
  await assert.rejects(as(db, owner, (tx) => tx.query("update public.event_invoices set status = 'sent' where id = $1", [inv])), /void invoice/);
  await assert.rejects(addLines(owner, inv));
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.event_invoice_payments (org_id, invoice_id, paid_on, amount, method) values ($1, $2, '2026-11-02', 10, 'cash')", [org, inv])));
});

test('payments: recorded by owners/managers, removed only by marking; invoices and payments can’t be hard-deleted', async () => {
  const inv = (await newInvoice(owner)).id;
  const p = await as(db, manager, (tx) => one(tx, "insert into public.event_invoice_payments (org_id, invoice_id, kind, paid_on, amount, method, reference) values ($1, $2, 'deposit', '2026-11-02', 1000, 'check', '#1042') returning id", [org, inv]));
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.event_invoice_payments (org_id, invoice_id, paid_on, amount, method) values ($1, $2, '2026-11-02', 0, 'cash')", [org, inv]))); // zero
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.event_invoice_payments (org_id, invoice_id, paid_on, amount, method) values ($1, $2, '2026-11-02', 5, 'cash')", [org, inv])));
  await assert.rejects(as(db, owner, (tx) => tx.query('update public.event_invoice_payments set amount = 1 where id = $1', [p.id]))); // amounts are fixed once recorded
  await as(db, owner, (tx) => tx.query('update public.event_invoice_payments set removed_at = now() where id = $1', [p.id]));
  for (const t of ['event_invoice_payments', 'event_invoices']) {
    const r = await as(db, owner, (tx) => tx.query(`delete from public.${t} where org_id = $1`, [org]).then((x) => x.affectedRows, (e) => e));
    assert.ok(r instanceof Error || r === 0, t);
  }
  assert.equal((await one(db, 'select count(*)::int n from public.event_invoice_payments where id = $1', [p.id])).n, 1);
});

test('only drafts can be deleted (marked, kept for history)', async () => {
  const draft = (await newInvoice(owner)).id;
  await as(db, owner, (tx) => tx.query('update public.event_invoices set deleted_at = now() where id = $1', [draft]));
  const sent = (await newInvoice(owner)).id;
  await setStatus(sent, 'sent');
  await assert.rejects(as(db, owner, (tx) => tx.query('update public.event_invoices set deleted_at = now() where id = $1', [sent])));
});

test('invoice numbers: per restaurant, next free number with the restaurant’s prefix', async () => {
  const n1 = (await as(db, owner, (tx) => one(tx, 'select public.next_event_invoice_number($1) as n', [org]))).n;
  assert.equal(n1, 'EV-0001');
  await newInvoice(owner, { number: 'EV-0002' }); // typed in by hand: skipped
  const n2 = (await as(db, manager, (tx) => one(tx, 'select public.next_event_invoice_number($1) as n', [org]))).n;
  assert.equal(n2, 'EV-0003');
  await as(db, owner, (tx) => tx.query("update public.event_invoice_settings set prefix = 'PE-' where org_id = $1", [org]));
  assert.equal((await as(db, owner, (tx) => one(tx, 'select public.next_event_invoice_number($1) as n', [org]))).n, 'PE-0004');
  // Another restaurant starts at 1 and can't use ours.
  assert.equal((await as(db, outsider, (tx) => one(tx, 'select public.next_event_invoice_number($1) as n', [otherOrg]))).n, 'EV-0001');
  await assert.rejects(as(db, outsider, (tx) => tx.query('select public.next_event_invoice_number($1)', [org])));
  await assert.rejects(as(db, chef, (tx) => tx.query('select public.next_event_invoice_number($1)', [org])));
  await assert.rejects(newInvoice(owner, { number: 'EV-0002' })); // unique per restaurant
  await newInvoice(outsider, { org: otherOrg, loc: otherLoc, number: 'EV-0002' }); // fine elsewhere
  // Users can't set the counter directly.
  await assert.rejects(as(db, owner, (tx) => tx.query('update public.event_invoice_settings set next_number = 1 where org_id = $1', [org])));
  assert.equal((await rows(outsider, 'select * from public.event_invoice_settings where org_id = $1', [org])).length, 0);
  assert.equal((await rows(chef, 'select * from public.event_invoice_settings')).length, 0);
});

test('anon sees nothing and can’t call the functions', async () => {
  for (const t of ['event_invoices', 'event_invoice_lines', 'event_invoice_payments', 'event_invoice_settings', 'event_sales_changes']) {
    const r = await as(db, 'anon', (tx) => tx.query(`select * from public.${t}`).then((x) => x.rows.length, (e) => e));
    assert.ok(r instanceof Error || r === 0, t);
  }
  await assert.rejects(as(db, 'anon', (tx) => tx.query('select public.next_event_invoice_number($1)', [org])));
  await assert.rejects(as(db, 'anon', (tx) => tx.query('select public.post_event_sales($1)', [org])));
});

test('saving lines is all or nothing, and only for your own invoices', async () => {
  const inv = (await newInvoice(owner)).id;
  const ok = [{ position: 0, description: 'Buffet', quantity: 30, unit_price: 42, per_person: true, category: 'food', taxable: true, amount: 1260, net_amount: 1260 }];
  assert.equal((await as(db, manager, (tx) => one(tx, 'select public.save_event_invoice_lines($1, $2::jsonb) as n', [inv, JSON.stringify(ok)]))).n, 1);
  const bad = [...ok, { ...ok[0], position: 1, description: '' }]; // second line invalid: nothing changes
  await assert.rejects(as(db, owner, (tx) => tx.query('select public.save_event_invoice_lines($1, $2::jsonb)', [inv, JSON.stringify(bad)])));
  assert.equal((await rows(owner, 'select description from public.event_invoice_lines where invoice_id = $1', [inv])).map((r) => r.description).join(), 'Buffet');
  await assert.rejects(as(db, outsider, (tx) => tx.query('select public.save_event_invoice_lines($1, $2::jsonb)', [inv, '[]'])));
  await assert.rejects(as(db, chef, (tx) => tx.query('select public.save_event_invoice_lines($1, $2::jsonb)', [inv, '[]'])));
  assert.equal((await rows(owner, 'select id from public.event_invoice_lines where invoice_id = $1', [inv])).length, 1);
});

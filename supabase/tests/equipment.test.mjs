// Equipment: fryers, oil change log, fried items. Isolation and roles. Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, chef, employee, outsider, org, other, loc, otherLoc, oil, fryer, item;
const one = async (tx, sql, p) => (await tx.query(sql, p)).rows[0];

async function join(email, role, uid) {
  const t = `tok-${email}`;
  await as(db, owner, (tx) => tx.query('insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, $2, $3, $4, $5)', [org, email, role, sha256(t), owner]));
  await as(db, uid, (tx) => tx.query('select public.accept_invitation($1)', [t]));
}
const newFryer = (who, o, l, name = 'Fryer 1', oilId = null) => as(db, who, (tx) => one(tx,
  "insert into public.equipment (org_id, location_id, kind, name, capacity_qty, capacity_unit, oil_ingredient_id, oil_type, oil_density, tracking, change_every_days) values ($1, $2, 'fryer', $3, 35, 'lb', $4, 'canola', 0.92, 'schedule', 4) returning id",
  [o, l, name, oilId]));

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'owner@example.test');
  chef = await createUser(db, 'chef@example.test');
  employee = await createUser(db, 'emp@example.test');
  outsider = await createUser(db, 'out@example.test');
  org = (await as(db, owner, (tx) => one(tx, "select public.create_organization('Fry Cafe', 'Main') as id"))).id;
  other = (await as(db, outsider, (tx) => one(tx, "select public.create_organization('Other', 'Main') as id"))).id;
  loc = (await one(db, 'select id from public.locations where org_id = $1', [org])).id;
  otherLoc = (await one(db, 'select id from public.locations where org_id = $1', [other])).id;
  await join('chef@example.test', 'chef', chef);
  await join('emp@example.test', 'employee', employee);
  oil = (await as(db, chef, (tx) => one(tx, "insert into public.ingredients (org_id, name, name_key, dimension) values ($1, 'Fryer oil', 'fryer oil', 'volume') returning id", [org]))).id;
  item = (await as(db, chef, (tx) => one(tx, "insert into public.menu_items (org_id, name, name_key, price) values ($1, 'Fries', 'fries', 4.00) returning id", [org]))).id;
});

test('chefs set up fryers; employees see them but cannot change them; outsiders see nothing', async () => {
  fryer = (await newFryer(chef, org, loc, 'Fryer 1', oil)).id;
  await as(db, chef, (tx) => tx.query("insert into public.equipment_menu_items (org_id, equipment_id, menu_item_id, fried_qty, fried_unit) values ($1, $2, $3, 6, 'oz')", [org, fryer, item]));
  assert.equal((await as(db, employee, (tx) => one(tx, 'select count(*)::int n from public.equipment where org_id = $1', [org]))).n, 1);
  await assert.rejects(newFryer(employee, org, loc, 'Sneaky'), /row-level security/);
  const upd = await as(db, employee, (tx) => tx.query("update public.equipment set name = 'Hacked' where id = $1", [fryer]));
  assert.equal(upd.affectedRows, 0);
  assert.equal((await as(db, employee, (tx) => one(tx, 'select count(*)::int n from public.equipment_menu_items where org_id = $1', [org]))).n, 0, 'fried-item amounts are kitchen data');
  for (const t of ['equipment', 'equipment_menu_items', 'oil_changes']) {
    assert.equal((await as(db, outsider, (tx) => one(tx, `select count(*)::int n from public.${t} where org_id = $1`, [org]))).n, 0, `${t} visible to outsider`);
  }
});

test('anyone with a login can log an oil change, only as themselves; only kitchen roles can delete one', async () => {
  const c = await as(db, employee, (tx) => one(tx, 'insert into public.oil_changes (org_id, equipment_id) values ($1, $2) returning logged_by', [org, fryer]));
  assert.equal(c.logged_by, employee);
  await assert.rejects(as(db, employee, (tx) => tx.query('insert into public.oil_changes (org_id, equipment_id, logged_by) values ($1, $2, $3)', [org, fryer, chef])), /permission denied|row-level security/); // column grant, or the policy where default grants exist
  await assert.rejects(as(db, outsider, (tx) => tx.query('insert into public.oil_changes (org_id, equipment_id) values ($1, $2)', [org, fryer])), /row-level security/);
  await assert.rejects(as(db, employee, (tx) => tx.query("insert into public.oil_changes (org_id, equipment_id, changed_at) values ($1, $2, now() + interval '3 days')", [org, fryer])), /check constraint/);
  const delEmp = await as(db, employee, (tx) => tx.query('delete from public.oil_changes where org_id = $1', [org]));
  assert.equal(delEmp.affectedRows, 0);
  const delChef = await as(db, chef, (tx) => tx.query('delete from public.oil_changes where org_id = $1', [org]));
  assert.equal(delChef.affectedRows, 1);
  assert.ok((await one(db, "select count(*)::int n from public.audit_log where entity_type = 'oil_changes'")).n >= 2);
});

test('oil changes can only be logged on fryers', async () => {
  const griddle = (await as(db, chef, (tx) => one(tx, "insert into public.equipment (org_id, location_id, kind, name) values ($1, $2, 'griddle', 'Flat-top') returning id", [org, loc]))).id;
  await assert.rejects(as(db, chef, (tx) => tx.query('insert into public.oil_changes (org_id, equipment_id) values ($1, $2)', [org, griddle])), /row-level security/);
  // Griddle butter as weekly usage linked to the equipment.
  const butter = (await as(db, chef, (tx) => one(tx, "insert into public.ingredients (org_id, name, name_key, dimension) values ($1, 'Butter', 'butter', 'mass') returning id", [org]))).id;
  await as(db, chef, (tx) => tx.query("insert into public.ongoing_usage (org_id, ingredient_id, quantity, unit, equipment_id) values ($1, $2, 2, 'lb', $3)", [org, butter, griddle]));
});

test('inventory counts: managers only; one count per location per day; no cross-org', async () => {
  await as(db, owner, (tx) => tx.query("insert into public.inventory_counts (org_id, location_id, count_date, food_value) values ($1, $2, '2026-11-29', 4210.55)", [org, loc]));
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.inventory_counts (org_id, location_id, count_date, food_value) values ($1, $2, '2026-11-29', 1)", [org, loc])), /duplicate key/);
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.inventory_counts (org_id, location_id, count_date, food_value) values ($1, $2, '2026-11-22', 1)", [org, loc])), /row-level security/);
  assert.equal((await as(db, employee, (tx) => one(tx, 'select count(*)::int n from public.inventory_counts where org_id = $1', [org]))).n, 0);
  assert.equal((await as(db, outsider, (tx) => one(tx, 'select count(*)::int n from public.inventory_counts where org_id = $1', [org]))).n, 0);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.inventory_counts (org_id, location_id, count_date, food_value) values ($1, $2, '2026-11-22', 1)", [org, otherLoc])), /row-level security/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.inventory_counts (org_id, location_id, count_date, food_value) values ($1, $2, '2026-11-15', -5)", [org, loc])), /check constraint/);
});

test('weight of one piece must be positive', async () => {
  await as(db, chef, (tx) => tx.query("update public.ingredients set each_weight_g = 226.8 where id = $1", [oil]));
  await assert.rejects(as(db, chef, (tx) => tx.query('update public.ingredients set each_weight_g = 0 where id = $1', [oil])), /check constraint/);
});

test('remembered matches and invoice locations cannot point into another organization; audit log survives', async () => {
  const theirIng = (await as(db, outsider, (tx) => one(tx, "insert into public.ingredients (org_id, name, name_key, dimension) values ($1, 'Their flour', 'their flour', 'mass') returning id", [other]))).id;
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.supplier_items (org_id, item_key, ingredient_id) values ($1, 'x|y', $2)", [org, theirIng])), /row-level security/);
  await as(db, chef, (tx) => tx.query("insert into public.supplier_items (org_id, item_key, ingredient_id) values ($1, 'x|y', $2)", [org, oil]));
  const inv = (await one(db, "insert into public.invoices (org_id, location_id, uploaded_by, status) values ($1, $2, $3, 'needs_review') returning id", [org, loc, owner])).id;
  await assert.rejects(as(db, chef, (tx) => tx.query('update public.invoices set location_id = $2 where id = $1', [inv, otherLoc])), /row-level security/);
  // Deleting an organization keeps its audit rows.
  const tmp = (await as(db, outsider, (tx) => one(tx, "select public.create_organization('Temp', 'Main') as id"))).id;
  const n = (await one(db, 'select count(*)::int n from public.audit_log where org_id = $1', [tmp])).n;
  assert.ok(n > 0);
  await as(db, outsider, (tx) => tx.query('delete from public.organizations where id = $1', [tmp]));
  assert.ok((await one(db, 'select count(*)::int n from public.audit_log where org_id = $1', [tmp])).n >= n);
});

test('no cross-org links', async () => {
  const theirOil = (await as(db, outsider, (tx) => one(tx, "insert into public.ingredients (org_id, name, name_key, dimension) values ($1, 'Their oil', 'their oil', 'volume') returning id", [other]))).id;
  await assert.rejects(newFryer(chef, org, otherLoc), /row-level security/);
  await assert.rejects(newFryer(chef, org, loc, 'X', theirOil), /row-level security/);
  const theirFryer = (await newFryer(outsider, other, otherLoc)).id;
  const theirItem = (await as(db, outsider, (tx) => one(tx, "insert into public.menu_items (org_id, name, name_key) values ($1, 'Theirs', 'theirs') returning id", [other]))).id;
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.equipment_menu_items (org_id, equipment_id, menu_item_id, fried_qty, fried_unit) values ($1, $2, $3, 1, 'oz')", [org, fryer, theirItem])), /row-level security/);
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.equipment_menu_items (org_id, equipment_id, menu_item_id, fried_qty, fried_unit) values ($1, $2, $3, 1, 'oz')", [org, theirFryer, item])), /row-level security/);
  await assert.rejects(as(db, employee, (tx) => tx.query('insert into public.oil_changes (org_id, equipment_id) values ($1, $2)', [org, theirFryer])), /row-level security/);
  const butter = (await one(db, "select id from public.ingredients where org_id = $1 and name = 'Butter'", [org])).id;
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.ongoing_usage (org_id, ingredient_id, quantity, unit, equipment_id) values ($1, $2, 1, 'lb', $3)", [org, butter, theirFryer])), /row-level security/);
});

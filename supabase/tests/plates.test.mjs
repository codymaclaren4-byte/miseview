// Menu item parts lists ("plates") and attached costs (marinade etc.). Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, chef, employee, outsider, org, other, chicken, sauce, marinade;
const one = async (tx, sql, p) => (await tx.query(sql, p)).rows[0];

async function join(email, role, uid) {
  const t = `tok-${email}`;
  await as(db, owner, (tx) => tx.query('insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, $2, $3, $4, $5)', [org, email, role, sha256(t), owner]));
  await as(db, uid, (tx) => tx.query('select public.accept_invitation($1)', [t]));
}
const saveItem = (who, o, id, header, lines) => as(db, who, (tx) => one(tx,
  'select public.save_menu_item($1, $2, $3::jsonb, $4::jsonb) as id', [o, id, JSON.stringify(header), JSON.stringify(lines)]));
const header = (name, price = '12.50') => ({ name, name_key: name.toLowerCase(), price, category: '', active: true });

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'owner@example.test');
  chef = await createUser(db, 'chef@example.test');
  employee = await createUser(db, 'emp@example.test');
  outsider = await createUser(db, 'out@example.test');
  org = (await as(db, owner, (tx) => one(tx, "select public.create_organization('Plate Cafe', 'Main') as id"))).id;
  other = (await as(db, outsider, (tx) => one(tx, "select public.create_organization('Other', 'Main') as id"))).id;
  await join('chef@example.test', 'chef', chef);
  await join('emp@example.test', 'employee', employee);
  chicken = (await as(db, chef, (tx) => one(tx, "insert into public.ingredients (org_id, name, name_key, dimension) values ($1, 'Chicken breast', 'chicken breast', 'mass') returning id", [org]))).id;
  sauce = (await as(db, chef, (tx) => one(tx, "insert into public.recipes (org_id, name, name_key, is_prep, yield_qty, yield_unit) values ($1, 'Burger sauce', 'burger sauce', true, 2, 'qt') returning id", [org]))).id;
  marinade = (await as(db, chef, (tx) => one(tx, "insert into public.recipes (org_id, name, name_key, is_prep, yield_qty, yield_unit) values ($1, 'Chicken marinade', 'chicken marinade', true, 1, 'gal') returning id", [org]))).id;
});

test('a menu item is saved with its parts list as a hidden plate recipe', async () => {
  const id = (await saveItem(chef, org, null, header('Chicken sandwich'), [
    { ingredient_id: chicken, quantity: '5', unit: 'oz' }, { sub_recipe_id: sauce, quantity: '1', unit: 'fl oz' },
  ])).id;
  const m = await one(db, 'select m.price::text, m.serving_qty::text, m.serving_unit, r.is_plate, r.is_prep, r.name, r.name_key, r.yield_unit from public.menu_items m join public.recipes r on r.id = m.recipe_id where m.id = $1', [id]);
  assert.deepEqual(m, { price: '12.50', serving_qty: '1.0000', serving_unit: 'portion', is_plate: true, is_prep: false, name: 'Chicken sandwich', name_key: 'menu:chicken sandwich', yield_unit: 'portion' });
  const lines = (await db.query('select l.ingredient_id, l.sub_recipe_id, l.quantity::text, l.unit from public.recipe_lines l join public.menu_items m on m.recipe_id = l.recipe_id where m.id = $1 order by position', [id])).rows;
  assert.deepEqual(lines.map((l) => [l.ingredient_id ?? l.sub_recipe_id, l.quantity, l.unit]), [[chicken, '5.0000', 'oz'], [sauce, '1.0000', 'fl oz']]);

  // Editing keeps the same plate; renaming follows; a recipe with the same name as the dish is still allowed.
  const plate = (await one(db, 'select recipe_id from public.menu_items where id = $1', [id])).recipe_id;
  await saveItem(chef, org, id, header('Crispy chicken sandwich', '13.00'), [{ ingredient_id: chicken, quantity: '6', unit: 'oz' }]);
  const after = await one(db, 'select m.recipe_id, r.name, m.price::text from public.menu_items m join public.recipes r on r.id = m.recipe_id where m.id = $1', [id]);
  assert.deepEqual(after, { recipe_id: plate, name: 'Crispy chicken sandwich', price: '13.00' });
  await as(db, chef, (tx) => tx.query("insert into public.recipes (org_id, name, name_key) values ($1, 'Crispy chicken sandwich', 'crispy chicken sandwich')", [org]));

  // Emptying the parts list removes the hidden plate.
  await saveItem(chef, org, id, header('Crispy chicken sandwich', '13.00'), []);
  assert.equal((await one(db, 'select recipe_id from public.menu_items where id = $1', [id])).recipe_id, null);
  assert.equal((await one(db, 'select count(*)::int n from public.recipes where id = $1', [plate])).n, 0);
});

test('an item that used a full recipe can be converted: the recipe becomes one part', async () => {
  const full = (await as(db, chef, (tx) => one(tx, "insert into public.recipes (org_id, name, name_key) values ($1, 'Club', 'club') returning id", [org]))).id;
  const id = (await as(db, chef, (tx) => one(tx, "insert into public.menu_items (org_id, name, name_key, recipe_id) values ($1, 'Club', 'club', $2) returning id", [org, full]))).id;
  await saveItem(chef, org, id, header('Club'), [{ sub_recipe_id: full, quantity: '1', unit: 'portion' }]);
  const r = await one(db, 'select r.is_plate, r.id <> $2 as new_plate from public.menu_items m join public.recipes r on r.id = m.recipe_id where m.id = $1', [id, full]);
  assert.deepEqual(r, { is_plate: true, new_plate: true });
  assert.equal((await one(db, 'select count(*)::int n from public.recipes where id = $1', [full])).n, 1, 'the original recipe is kept');
});

test('a plate cannot be used inside a recipe or as an attached cost', async () => {
  const id = (await saveItem(chef, org, null, header('Wings'), [{ ingredient_id: chicken, quantity: '10', unit: 'oz' }])).id;
  const plate = (await one(db, 'select recipe_id from public.menu_items where id = $1', [id])).recipe_id;
  const r = (await as(db, chef, (tx) => one(tx, "insert into public.recipes (org_id, name, name_key) values ($1, 'Platter', 'platter') returning id", [org]))).id;
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.recipe_lines (org_id, recipe_id, position, sub_recipe_id, quantity, unit) values ($1, $2, 0, $3, 1, 'portion')", [org, r, plate])), /can't be used inside a recipe/);
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.ingredient_addons (org_id, ingredient_id, addon_recipe_id, covers_qty, covers_unit) values ($1, $2, $3, 40, 'lb')", [org, chicken, plate])), /row-level security/);
});

test('attached costs: chefs manage them; employees and outsiders cannot; no cross-org links', async () => {
  const a = await as(db, chef, (tx) => one(tx, "insert into public.ingredient_addons (org_id, ingredient_id, addon_recipe_id, covers_qty, covers_unit) values ($1, $2, $3, 40, 'lb') returning batches::text, covers_qty::text", [org, chicken, marinade]));
  assert.deepEqual(a, { batches: '1.0000', covers_qty: '40.0000' });
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.ingredient_addons (org_id, ingredient_id, addon_recipe_id, covers_qty, covers_unit) values ($1, $2, $3, 20, 'lb')", [org, chicken, marinade])), /duplicate key/);
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.ingredient_addons (org_id, ingredient_id, addon_recipe_id, covers_qty, covers_unit) values ($1, $2, $3, 0, 'lb')", [org, chicken, sauce])), /check constraint/);
  for (const who of [employee, outsider]) {
    assert.equal((await as(db, who, (tx) => one(tx, 'select count(*)::int n from public.ingredient_addons where org_id = $1', [org]))).n, 0);
    await assert.rejects(as(db, who, (tx) => tx.query("insert into public.ingredient_addons (org_id, ingredient_id, addon_recipe_id, covers_qty, covers_unit) values ($1, $2, $3, 10, 'lb')", [org, chicken, sauce])), /row-level security/);
  }
  const theirs = (await as(db, outsider, (tx) => one(tx, "insert into public.recipes (org_id, name, name_key) values ($1, 'Their rub', 'their rub') returning id", [other]))).id;
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.ingredient_addons (org_id, ingredient_id, addon_recipe_id, covers_qty, covers_unit) values ($1, $2, $3, 10, 'lb')", [org, chicken, theirs])), /row-level security/);
  // Changes made by people are audited.
  assert.ok((await one(db, "select count(*)::int n from public.audit_log where entity_type = 'ingredient_addons'")).n >= 1);
});

test('employees and outsiders cannot save menu items; no cross-org parts', async () => {
  await assert.rejects(saveItem(employee, org, null, header('Nope'), [{ ingredient_id: chicken, quantity: '1', unit: 'oz' }]), /row-level security/);
  await assert.rejects(saveItem(outsider, org, null, header('Nope'), []), /row-level security/);
  const theirIng = (await as(db, outsider, (tx) => one(tx, "insert into public.ingredients (org_id, name, name_key, dimension) values ($1, 'Their salt', 'their salt', 'mass') returning id", [other]))).id;
  await assert.rejects(saveItem(chef, org, null, header('Salty'), [{ ingredient_id: theirIng, quantity: '1', unit: 'g' }]), /row-level security/);
  assert.equal((await one(db, "select count(*)::int n from public.menu_items where name = 'Salty'")).n, 0, 'nothing half-saved');
  const theirItem = (await as(db, outsider, (tx) => one(tx, "insert into public.menu_items (org_id, name, name_key) values ($1, 'Theirs', 'theirs') returning id", [other]))).id;
  await assert.rejects(saveItem(chef, org, theirItem, header('Hijack'), []), /not found/);
});

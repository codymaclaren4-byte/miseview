// Costing tables: isolation, roles, cross-org references, price-as-of-date. Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, owner, chef, employee, outsider, org, other, loc, otherLoc;
const one = async (tx, sql, p) => (await tx.query(sql, p)).rows[0];
const rows = async (tx, sql, p) => (await tx.query(sql, p)).rows;
const rows_ = rows;

async function join(email, role, uid) {
  const t = `tok-${email}`;
  await as(db, owner, (tx) => tx.query('insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, $2, $3, $4, $5)', [org, email, role, sha256(t), owner]));
  await as(db, uid, (tx) => tx.query('select public.accept_invitation($1)', [t]));
}
const newIngredient = (who, o, name, dim = 'mass') => as(db, who, (tx) => one(tx,
  'insert into public.ingredients (org_id, name, name_key, dimension) values ($1, $2, lower($2), $3) returning id', [o, name, dim]));

before(async () => {
  db = await freshDb();
  owner = await createUser(db, 'owner@example.test');
  chef = await createUser(db, 'chef@example.test');
  employee = await createUser(db, 'emp@example.test');
  outsider = await createUser(db, 'out@example.test');
  org = (await as(db, owner, (tx) => one(tx, "select public.create_organization('Cost Cafe', 'Main') as id"))).id;
  other = (await as(db, outsider, (tx) => one(tx, "select public.create_organization('Other', 'Main') as id"))).id;
  loc = (await one(db, 'select id from public.locations where org_id = $1', [org])).id;
  otherLoc = (await one(db, 'select id from public.locations where org_id = $1', [other])).id;
  await join('chef@example.test', 'chef', chef);
  await join('emp@example.test', 'employee', employee);
});

test('kitchen data: chefs can create; employees and outsiders see nothing', async () => {
  const flour = (await newIngredient(chef, org, 'Flour')).id;
  const recipe = (await as(db, chef, (tx) => one(tx, "insert into public.recipes (org_id, name, name_key) values ($1, 'Bread', 'bread') returning id", [org]))).id;
  await as(db, chef, (tx) => tx.query("insert into public.recipe_lines (org_id, recipe_id, position, ingredient_id, quantity, unit) values ($1, $2, 0, $3, 500, 'g')", [org, recipe, flour]));
  await as(db, chef, (tx) => tx.query("insert into public.menu_items (org_id, name, name_key, price, recipe_id) values ($1, 'Bread plate', 'bread plate', 6.00, $2)", [org, recipe]));
  for (const who of [employee, outsider]) {
    await as(db, who, async (tx) => {
      for (const t of ['ingredients', 'recipes', 'recipe_lines', 'menu_items', 'ongoing_usage', 'supplier_items']) {
        assert.equal((await one(tx, `select count(*)::int n from public.${t} where org_id = $1`, [org])).n, 0, `${t} visible`);
      }
    });
  }
  await assert.rejects(newIngredient(employee, org, 'Sneaky'), /row-level security/);
  await assert.rejects(newIngredient(outsider, org, 'Sneaky'), /row-level security/);
});

test('sales by item: summed in the database, with what each item counts as (food / alcohol / not sales)', async () => {
  const burger = (await as(db, owner, (tx) => one(tx, "insert into public.menu_items (org_id, name, name_key, price) values ($1, 'SBI Burger', 'sbi burger', 12) returning id", [org]))).id;
  const wine = (await as(db, owner, (tx) => one(tx, "insert into public.menu_items (org_id, name, name_key, price, sales_category) values ($1, 'SBI Wine', 'sbi wine', 9, 'alcohol') returning id", [org]))).id;
  const imp = (await one(db, "insert into public.sales_imports (org_id, location_id, file_name, file_sha256, period_start, period_end, row_count, net_sales) values ($1, $2, 'sbi.csv', $3, '2026-09-07', '2026-09-13', 4, 0) returning id", [org, loc, 'c'.repeat(64)])).id;
  const add = (date, name, key, menu, qty, net) => db.query('insert into public.sales_lines (org_id, import_id, location_id, sale_date, item_name, item_key, menu_item_id, quantity, net_sales) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [org, imp, loc, date, name, key, menu, qty, net]);
  await add('2026-09-08', 'Burger', 'burger', burger, 10, '120.00');
  await add('2026-09-09', 'Burger', 'burger', burger, 5, '60.00');
  await add('2026-09-09', 'House Red', 'house red', wine, 4, '36.00');
  await add('2026-09-10', 'Gift Card', 'gift card', null, 1, '50.00');
  await as(db, owner, (tx) => tx.query("insert into public.sales_item_settings (org_id, item_key, category) values ($1, 'gift card', 'not_sales')", [org]));
  const rows = await as(db, owner, (tx) => rows_(tx, "select menu_item_id, item_key, quantity, net_sales, row_count, sales_category from public.sales_by_item($1, '2026-09-07', '2026-09-13')", [org]));
  const by = Object.fromEntries(rows.map((r) => [r.item_key, r]));
  assert.deepEqual([by.burger.quantity, by.burger.net_sales, by.burger.row_count, by.burger.sales_category], ['15.000', '180.00', 2, 'food']);
  assert.equal(by['house red'].sales_category, 'alcohol');
  assert.equal(by['gift card'].sales_category, 'not_sales');
  // Chefs can't read sales (owner/manager data), nor set what POS items count as.
  assert.equal((await as(db, chef, (tx) => rows_(tx, "select * from public.sales_by_item($1, '2026-09-07', '2026-09-13')", [org]))).length, 0);
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.sales_item_settings (org_id, item_key, category) values ($1, 'x', 'alcohol')", [org])), /row-level security/);
  assert.equal((await as(db, outsider, (tx) => rows_(tx, "select * from public.sales_by_item($1, null, null)", [org]))).length, 0);
  await db.query('delete from public.sales_imports where id = $1', [imp]);
  await db.query('delete from public.sales_item_settings where org_id = $1', [org]);
  await db.query('delete from public.menu_items where id = any($1)', [[burger, wine]]);
});

test('no cross-org references (recipe line, menu item, ongoing usage, alias)', async () => {
  const foreignIng = (await newIngredient(outsider, other, 'Their salt')).id;
  const foreignRecipe = (await as(db, outsider, (tx) => one(tx, "insert into public.recipes (org_id, name, name_key) values ($1, 'Theirs', 'theirs') returning id", [other]))).id;
  const mine = (await as(db, owner, (tx) => one(tx, "insert into public.recipes (org_id, name, name_key) values ($1, 'Mine', 'mine') returning id", [org]))).id;
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.recipe_lines (org_id, recipe_id, position, ingredient_id, quantity, unit) values ($1, $2, 0, $3, 1, 'g')", [org, mine, foreignIng])), /row-level security/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.recipe_lines (org_id, recipe_id, position, sub_recipe_id, quantity, unit) values ($1, $2, 0, $3, 1, 'portion')", [org, mine, foreignRecipe])), /row-level security/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.recipe_lines (org_id, recipe_id, position) values ($1, $2, 0)", [org, foreignRecipe])), /row-level security/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.menu_items (org_id, name, name_key, recipe_id) values ($1, 'X', 'x', $2)", [org, foreignRecipe])), /row-level security/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.ongoing_usage (org_id, ingredient_id, quantity, unit) values ($1, $2, 1, 'g')", [org, foreignIng])), /row-level security/);
  const foreignMenu = (await as(db, outsider, (tx) => one(tx, "insert into public.menu_items (org_id, name, name_key) values ($1, 'Their item', 'their item') returning id", [other]))).id;
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.menu_item_aliases (org_id, alias_key, menu_item_id) values ($1, 'x', $2)", [org, foreignMenu])), /row-level security/);
});

test('recipe checks: unit list, no self-reference, quantity > 0', async () => {
  const r = (await as(db, owner, (tx) => one(tx, "insert into public.recipes (org_id, name, name_key) values ($1, 'Checks', 'checks') returning id", [org]))).id;
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.recipe_lines (org_id, recipe_id, position, raw_text, quantity, unit) values ($1, $2, 0, 'x', 1, 'handful')", [org, r])), /check constraint/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.recipe_lines (org_id, recipe_id, position, sub_recipe_id, quantity, unit) values ($1, $2, 0, $2, 1, 'portion')", [org, r])), /check constraint/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.recipe_lines (org_id, recipe_id, position, raw_text, quantity, unit) values ($1, $2, 0, 'x', 0, 'g')", [org, r])), /check constraint/);
});

test('ingredients used in a recipe cannot be deleted', async () => {
  const salt = (await newIngredient(owner, org, 'Salt')).id;
  const r = (await as(db, owner, (tx) => one(tx, "insert into public.recipes (org_id, name, name_key) values ($1, 'Salty', 'salty') returning id", [org]))).id;
  await as(db, owner, (tx) => tx.query("insert into public.recipe_lines (org_id, recipe_id, position, ingredient_id, quantity, unit) values ($1, $2, 0, $3, 2, 'g')", [org, r, salt]));
  await assert.rejects(as(db, owner, (tx) => tx.query('delete from public.ingredients where id = $1', [salt])), /foreign key/);
});

test('price as of a date: latest approved, dated purchase on or before it', async () => {
  const butter = (await newIngredient(owner, org, 'Butter')).id;
  const inv = async (date, status, cost) => {
    const id = (await one(db, `insert into public.invoices (org_id, location_id, uploaded_by, status, invoice_date, approved_at)
      values ($1, $2, $3, $4, $5, now()) returning id`, [org, loc, owner, status, date])).id;
    await db.query(`insert into public.invoice_lines (org_id, invoice_id, position, kind, description, ingredient_id, cost_per_base)
      values ($1, $2, 0, 'product', 'BUTTER', $3, $4)`, [org, id, butter, cost]);
  };
  await inv('2026-10-01', 'approved', '0.01000000');
  await inv('2026-11-01', 'approved', '0.01200000');
  await inv('2026-11-15', 'needs_review', '0.99000000');   // not approved: ignored
  await inv(null, 'approved', '0.88000000');               // undated: ignored
  await inv('2026-12-20', 'approved', '0.01500000');       // after the date: ignored for November
  const price = async (date) => (await as(db, owner, (tx) => rows(tx, 'select * from public.ingredient_prices_as_of($1, $2)', [org, date]))).find((r) => r.ingredient_id === butter);
  assert.equal(await price('2026-09-30'), undefined);
  assert.equal((await price('2026-10-20')).cost_per_base, '0.01000000');
  assert.equal((await price('2026-11-30')).cost_per_base, '0.01200000');
  assert.equal((await price('2026-12-31')).cost_per_base, '0.01500000');
  // Outsiders get nothing
  const leak = await as(db, outsider, (tx) => rows(tx, 'select * from public.ingredient_prices_as_of($1, $2)', [org, '2026-12-31']));
  assert.deepEqual(leak, []);
  const hist = await as(db, chef, (tx) => rows(tx, 'select * from public.ingredient_price_history($1)', [butter]));
  assert.equal(hist.length, 3);
  // Latest (Dec 20, 0.015) vs previous approved purchase (Nov 1, 0.012)
  const ch = (await as(db, owner, (tx) => rows(tx, 'select * from public.price_changes_since($1, $2)', [org, '2026-12-01']))).find((r) => r.ingredient_id === butter);
  assert.deepEqual([ch.latest, ch.previous], ['0.01500000', '0.01200000']);
  assert.equal((await as(db, owner, (tx) => rows(tx, 'select * from public.price_changes_since($1, $2)', [org, '2026-12-25']))).length, 0);
  assert.equal((await as(db, outsider, (tx) => rows(tx, 'select * from public.price_changes_since($1, $2)', [org, '2026-01-01']))).length, 0);
});

test('sales and P&L: owners/managers only; users cannot write snapshots or sales lines', async () => {
  const imp = (await one(db, `insert into public.sales_imports (org_id, location_id, file_name, file_sha256, period_start, period_end, row_count, net_sales)
    values ($1, $2, 'x.csv', $3, '2026-11-23', '2026-11-29', 1, 100) returning id`, [org, loc, sha256('file1')])).id;
  await db.query(`insert into public.sales_lines (org_id, import_id, location_id, sale_date, item_name, item_key, quantity, net_sales)
    values ($1, $2, $3, '2026-11-24', 'Burger', 'burger', 10, 100)`, [org, imp, loc]);
  await db.query(`insert into public.pnl_weeks (org_id, location_key, week_start, data) values ($1, 'all', '2026-11-23', '{}')`, [org]);
  for (const who of [chef, employee, outsider]) {
    await as(db, who, async (tx) => {
      for (const t of ['sales_imports', 'sales_lines', 'pnl_weeks']) {
        assert.equal((await one(tx, `select count(*)::int n from public.${t} where org_id = $1`, [org])).n, 0, `${t} visible`);
      }
    });
  }
  await as(db, owner, async (tx) => {
    assert.equal((await one(tx, 'select count(*)::int n from public.sales_lines where org_id = $1', [org])).n, 1);
  });
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.pnl_weeks (org_id, location_key, week_start, data) values ($1, 'all', '2026-11-30', '{}')", [org])), /permission denied/);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.sales_lines (org_id, import_id, location_id, sale_date, item_name, item_key, quantity, net_sales) values ($1, $2, $3, '2026-11-24', 'x', 'x', 1, 1)", [org, imp, loc])), /permission denied/);
  await assert.rejects(as(db, owner, (tx) => tx.query('update public.sales_lines set net_sales = 1 where org_id = $1', [org])), /permission denied/);
  // The same file can't be imported twice
  await assert.rejects(db.query(`insert into public.sales_imports (org_id, location_id, file_name, file_sha256, period_start, period_end, row_count, net_sales)
    values ($1, $2, 'x.csv', $3, '2026-11-23', '2026-11-29', 1, 100)`, [org, loc, sha256('file1')]), /duplicate key/);
});

test('recipe import files: own uploading import only', async () => {
  const imp = (await as(db, chef, (tx) => one(tx, "insert into public.recipe_imports (org_id, created_by, status, file_name, content_type) values ($1, $2, 'uploading', 'r.pdf', 'application/pdf') returning id", [org, chef]))).id;
  const put = (who, name) => as(db, who, (tx) => tx.query("insert into storage.objects (bucket_id, name) values ('imports', $1)", [name]));
  await put(chef, `${org}/${imp}/0.pdf`);
  await assert.rejects(put(owner, `${org}/${imp}/0.jpg`), /row-level security/);
  await assert.rejects(put(outsider, `${org}/${imp}/0.png`), /row-level security/);
  await assert.rejects(put(chef, `${org}/${imp}/1.pdf`), /row-level security/);
  await assert.rejects(as(db, chef, (tx) => tx.query("insert into public.recipe_imports (org_id, created_by, status) values ($1, $2, 'done')", [org, chef])), /row-level security/);
  await assert.rejects(as(db, employee, (tx) => tx.query("insert into public.recipe_imports (org_id, created_by, status) values ($1, $2, 'uploading')", [org, employee])), /row-level security/);
});

test('advisor log: readable only by its author (owner/manager)', async () => {
  await db.query("insert into public.advisor_messages (org_id, user_id, role, content) values ($1, $2, 'user', 'synthetic question')", [org, owner]);
  assert.equal((await as(db, owner, (tx) => rows(tx, 'select * from public.advisor_messages'))).length, 1);
  assert.equal((await as(db, chef, (tx) => rows(tx, 'select * from public.advisor_messages'))).length, 0);
  assert.equal((await as(db, outsider, (tx) => rows(tx, 'select * from public.advisor_messages'))).length, 0);
  await assert.rejects(as(db, owner, (tx) => tx.query("insert into public.advisor_messages (org_id, user_id, role, content) values ($1, $2, 'assistant', 'forged')", [org, owner])), /permission denied/);
});

test('save_recipe: atomic; a bad line saves nothing; RLS applies', async () => {
  const flour = (await newIngredient(owner, org, 'Flour 2')).id;
  const header = { name: 'Atomic loaf', name_key: 'atomic loaf', yield_qty: '2', yield_unit: 'portion' };
  const id = (await as(db, chef, (tx) => one(tx, 'select public.save_recipe($1, null, $2, $3) as id',
    [org, header, JSON.stringify([{ ingredient_id: flour, quantity: '500', unit: 'g' }, { raw_text: 'pinch of salt' }])]))).id;
  assert.equal((await one(db, 'select count(*)::int n from public.recipe_lines where recipe_id = $1', [id])).n, 2);
  // Update with an invalid unit: whole save fails, old lines stay
  await assert.rejects(as(db, chef, (tx) => tx.query('select public.save_recipe($1, $2, $3, $4)',
    [org, id, header, JSON.stringify([{ ingredient_id: flour, quantity: '1', unit: 'bucket' }])])), /check constraint/);
  assert.equal((await one(db, 'select count(*)::int n from public.recipe_lines where recipe_id = $1', [id])).n, 2);
  // Exact decimals preserved
  await as(db, chef, (tx) => tx.query('select public.save_recipe($1, $2, $3, $4)', [org, id, header, JSON.stringify([{ ingredient_id: flour, quantity: '0.3333', unit: 'cup' }])]));
  assert.equal((await one(db, 'select quantity::text q from public.recipe_lines where recipe_id = $1', [id])).q, '0.3333');
  // Outsider cannot overwrite it, and employees cannot create
  await assert.rejects(as(db, outsider, (tx) => tx.query('select public.save_recipe($1, $2, $3, $4)', [org, id, header, '[]'])), /not found|row-level security/);
  await assert.rejects(as(db, employee, (tx) => tx.query('select public.save_recipe($1, null, $2, $3)', [org, { ...header, name: 'E', name_key: 'e' }, '[]'])), /row-level security/);
});

test('server (service_role) can save imported recipe drafts', async () => {
  const id = (await as(db, 'service', (tx) => one(tx, 'select public.save_recipe($1, null, $2, $3) as id',
    [org, { name: 'Imported draft', name_key: 'imported draft', yield_qty: '1', yield_unit: 'portion', status: 'draft', source: 'import' }, JSON.stringify([{ raw_text: '2 cloves garlic' }])]))).id;
  const r = await one(db, 'select status, source from public.recipes where id = $1', [id]);
  assert.deepEqual(r, { status: 'draft', source: 'import' });
});

test('an owner can delete a fully loaded organization; in-use items still can’t be deleted one by one', async () => {
  const u = await createUser(db, 'full@example.test');
  const o = (await as(db, u, (tx) => one(tx, "select public.create_organization('Full Org', 'Main') as id"))).id;
  const l = (await one(db, 'select id from public.locations where org_id = $1', [o])).id;
  const ing = (await newIngredient(u, o, 'Thing')).id;
  const prep = (await as(db, u, (tx) => one(tx, 'select public.save_recipe($1, null, $2, $3) as id', [o, { name: 'Prep', name_key: 'prep', yield_qty: '1', yield_unit: 'qt', is_prep: true }, JSON.stringify([{ ingredient_id: ing, quantity: '1', unit: 'ea' }])]))).id;
  const dish = (await as(db, u, (tx) => one(tx, 'select public.save_recipe($1, null, $2, $3) as id', [o, { name: 'Dish', name_key: 'dish', yield_qty: '1', yield_unit: 'portion' }, JSON.stringify([{ sub_recipe_id: prep, quantity: '4', unit: 'fl oz' }])]))).id;
  await as(db, u, (tx) => tx.query("insert into public.menu_items (org_id, name, name_key, price, recipe_id) values ($1, 'Dish', 'dish', 9, $2)", [o, dish]));
  const inv = (await one(db, "insert into public.invoices (org_id, location_id, uploaded_by, status) values ($1, $2, $3, 'approved') returning id", [o, l, u])).id;
  await db.query("insert into public.invoice_lines (org_id, invoice_id, position, kind, description, ingredient_id) values ($1, $2, 0, 'product', 'x', $3)", [o, inv, ing]);
  const imp = (await one(db, "insert into public.sales_imports (org_id, location_id, file_name, file_sha256, period_start, period_end, row_count, net_sales) values ($1, $2, 'f', $3, '2026-11-02', '2026-11-08', 1, 1) returning id", [o, l, sha256('full')])).id;
  await db.query("insert into public.sales_lines (org_id, import_id, location_id, sale_date, item_name, item_key, quantity, net_sales) values ($1, $2, $3, '2026-11-03', 'Dish', 'dish', 1, 9)", [o, imp, l]);

  // One by one: refused while in use
  await assert.rejects(as(db, u, (tx) => tx.query('delete from public.ingredients where id = $1', [ing])), /foreign key/);
  await assert.rejects(as(db, u, (tx) => tx.query('delete from public.recipes where id = $1', [prep])), /foreign key/);
  await assert.rejects(as(db, u, (tx) => tx.query('delete from public.locations where id = $1', [l])), /foreign key/);
  // Whole organization: everything goes
  const d = await as(db, u, (tx) => tx.query('delete from public.organizations where id = $1', [o]));
  assert.equal(d.affectedRows, 1);
  for (const t of ['recipes', 'recipe_lines', 'ingredients', 'invoices', 'invoice_lines', 'sales_lines', 'menu_items', 'locations']) {
    assert.equal((await one(db, `select count(*)::int n from public.${t} where org_id = $1`, [o])).n, 0, t);
  }
});

test('week start setting: owners/managers only', async () => {
  await as(db, owner, (tx) => tx.query('update public.organizations set week_starts_on = 0 where id = $1', [org]));
  const r = await as(db, chef, (tx) => tx.query('update public.organizations set week_starts_on = 3 where id = $1', [org]));
  assert.equal(r.affectedRows, 0);
  await assert.rejects(as(db, owner, (tx) => tx.query('update public.organizations set week_starts_on = 9 where id = $1', [org])), /check constraint/);
});

test('sales_by_month splits food, bar and not-sales; managers only see their own org', async () => {
  const { freshDb: f2, createUser: cu, as: as2 } = await import('./harness.mjs');
  const db2 = await f2();
  const o = await cu(db2, 'm-owner@example.test');
  const x = await cu(db2, 'm-out@example.test');
  const org2 = (await as2(db2, o, (tx) => tx.query("select public.create_organization('Monthly Cafe', 'Main') as id"))).rows[0].id;
  const loc2 = (await db2.query('select id from public.locations where org_id = $1', [org2])).rows[0].id;
  const imp = (await db2.query("insert into public.sales_imports (org_id, location_id, file_name, file_sha256, period_start, period_end, row_count, net_sales) values ($1, $2, 'm.csv', $3, '2026-10-01', '2026-11-30', 3, 0) returning id", [org2, loc2, 'c'.repeat(64)])).rows[0].id;
  const ipa = (await db2.query("insert into public.menu_items (org_id, name, name_key, sales_category) values ($1, 'IPA', 'ipa', 'alcohol') returning id", [org2])).rows[0].id;
  await db2.query("insert into public.sales_item_settings (org_id, item_key, category) values ($1, 'gift card', 'not_sales')", [org2]);
  await db2.query(`insert into public.sales_lines (org_id, import_id, location_id, sale_date, item_name, item_key, menu_item_id, quantity, net_sales) values
    ($1, $2, $3, '2026-10-05', 'Burger', 'burger', null, 10, 120.50), ($1, $2, $3, '2026-10-20', 'IPA', 'ipa', $4, 4, 28),
    ($1, $2, $3, '2026-11-02', 'Gift Card', 'gift card', null, 1, 50), ($1, $2, $3, '2026-11-03', 'Burger', 'burger', null, 1, 12)`, [org2, imp, loc2, ipa]);
  const r = (await as2(db2, o, (tx) => tx.query("select * from public.sales_by_month($1, '2026-09-01', '2026-11-30')", [org2]))).rows;
  assert.deepEqual(r.map((x2) => [x2.month.toISOString().slice(0, 7), Number(x2.food_sales), Number(x2.alcohol_sales), Number(x2.not_sales)]), [['2026-10', 120.5, 28, 0], ['2026-11', 12, 0, 50]]);
  const other = (await as2(db2, x, (tx) => tx.query("select * from public.sales_by_month($1, '2026-09-01', '2026-11-30')", [org2]))).rows;
  assert.equal(other.length, 0);
});

// Costing + weekly P&L on the real STAGING database (synthetic data, cleaned up afterwards).
// Verifies: recipe cost from linked invoice prices, as-of-week pricing, freezing, and that
// later price changes never alter a frozen week.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanup, loadEnv, makeUser } from './staging-env';

loadEnv();

let owner: { id: string; client: SupabaseClient };
let org: string, loc: string, bun: string, chicken: string, recipe: string, menuItem: string;

// Week of Mon 2026-10-05 .. Sun 2026-10-11 (in the past, so it freezes)
const WEEK = '2026-10-05';

async function admin() { const { adminClient } = await import('@/lib/supabase/admin'); return adminClient(); }

async function purchase(date: string, ingredientId: string, desc: string, unitPrice: string, packSize: string, packUnit: string, costPerBase: string) {
  const db = await admin();
  const { data: inv } = await db.from('invoices').insert({ org_id: org, location_id: loc, uploaded_by: owner.id, status: 'approved', invoice_date: date, supplier_name: 'Int Supplier (synthetic)', total: unitPrice as unknown as number, approved_at: new Date().toISOString() }).select('id').single();
  await db.from('invoice_lines').insert({ org_id: org, invoice_id: inv!.id, position: 0, kind: 'product', description: desc, quantity: 1, unit_price: unitPrice as unknown as number, line_total: unitPrice as unknown as number, pack_size: packSize as unknown as number, pack_unit: packUnit, ingredient_id: ingredientId, cost_per_base: costPerBase as unknown as number });
}

beforeAll(async () => {
  owner = await makeUser('costing');
  org = (await owner.client.rpc('create_organization', { p_name: 'Costing Int (synthetic)', p_location_name: 'Main' })).data;
  loc = (await owner.client.from('locations').select('id').eq('org_id', org).single()).data!.id;
  bun = (await owner.client.from('ingredients').insert({ org_id: org, name: 'Bun', name_key: 'bun', dimension: 'count' }).select('id').single()).data!.id;
  chicken = (await owner.client.from('ingredients').insert({ org_id: org, name: 'Chicken', name_key: 'chicken', dimension: 'mass' }).select('id').single()).data!.id;
  // Prices in effect during the week: bun $0.50 each; chicken $4.00/lb = 4/453.59237 per g
  await purchase('2026-10-01', bun, 'BUN 60CT', '30.00', '60', 'EA', '0.50000000');
  await purchase('2026-10-02', chicken, 'CHICKEN 10LB', '40.00', '10', 'LB', '0.00881849');
  recipe = (await owner.client.rpc('save_recipe', { p_org: org, p_recipe: null as unknown as string, p_header: { name: 'Int sandwich', name_key: 'int sandwich', yield_qty: '1', yield_unit: 'portion' },
    p_lines: [{ ingredient_id: bun, quantity: '1', unit: 'ea' }, { ingredient_id: chicken, quantity: '4', unit: 'oz' }] })).data;
  menuItem = (await owner.client.from('menu_items').insert({ org_id: org, name: 'Int sandwich', name_key: 'int sandwich', price: 10, recipe_id: recipe }).select('id').single()).data!.id;
  const db = await admin();
  const { data: imp } = await db.from('sales_imports').insert({ org_id: org, location_id: loc, file_name: 'int.csv', file_sha256: 'a'.repeat(64), period_start: WEEK, period_end: '2026-10-11', row_count: 1, net_sales: 1000 }).select('id').single();
  await db.from('sales_lines').insert({ org_id: org, import_id: imp!.id, location_id: loc, sale_date: '2026-10-07', item_name: 'Int sandwich', item_key: 'int sandwich', menu_item_id: menuItem, quantity: 100, net_sales: 1000 });
});
afterAll(async () => { await cleanup([org].filter(Boolean), [owner?.id].filter(Boolean)); });

describe('costing and weekly P&L on staging', () => {
  it('computes the week from that week’s prices', async () => {
    const { computeWeekData } = await import('@/lib/pnl/week');
    const d = await computeWeekData(owner.client as never, org, WEEK, null);
    // Cost per sandwich: bun 0.50 + 4 oz chicken (113.3980925 g x 0.00881849) = 0.50 + 1.00000 ≈ 1.50
    expect(d.items[0].unitCost).toBe('1.5000');
    expect(d.netSales).toBe('1000');
    expect(d.purchases).toBe('0'); // purchases were dated before the week
    expect(Number(d.theoreticalPct)).toBeCloseTo(15, 2); // 150 / 1000
  });

  it('freezes a finished week and later price changes never alter it', async () => {
    const { getWeek } = await import('@/lib/pnl/freeze');
    const first = await getWeek(owner.client as never, org, WEEK, null, owner.id);
    expect(first.frozen).toBe(true);
    const frozenPct = first.data.theoreticalPct;
    // Bun price doubles AFTER the week
    await purchase('2026-11-15', bun, 'BUN 60CT', '60.00', '60', 'EA', '1.00000000');
    const again = await getWeek(owner.client as never, org, WEEK, null, owner.id);
    expect(again.data.theoreticalPct).toBe(frozenPct);
    expect(again.newerData).toBe(false); // the new invoice is outside the week
    // A fresh calculation for today uses the new price
    const { loadCosting } = await import('@/lib/costing/context');
    const { costMenuItem } = await import('@/core/costing');
    const c = await loadCosting(owner.client as never, org, '2026-12-01');
    expect(costMenuItem(c.menu.get(menuItem)!, c.ctx).cost!.toFixed(4)).toBe('2.0000');
  });

  it('a store receipt with a stock pot: only the food counts as food cost', async () => {
    // Week of Mon 2026-10-12. Receipt: chicken $40.00 (poultry), 12qt stock pot $64.99 (equipment),
    // tax $5.20 printed only in the footer. Total $110.19.
    const db = await admin();
    const { data: inv } = await db.from('invoices').insert({ org_id: org, location_id: loc, uploaded_by: owner.id, status: 'approved', invoice_date: '2026-10-14', supplier_name: 'Restaurant Supply Store (synthetic)', total: '110.19' as unknown as number, approved_at: new Date().toISOString() }).select('id').single();
    await db.from('invoice_lines').insert([
      { org_id: org, invoice_id: inv!.id, position: 0, kind: 'product', description: 'CHKN BRST BNLS 10#', line_total: '40.00' as unknown as number, category: 'poultry' },
      { org_id: org, invoice_id: inv!.id, position: 1, kind: 'product', description: '12QT STOCK POT', line_total: '64.99' as unknown as number, category: 'equipment' },
    ]);
    const { computeWeekData } = await import('@/lib/pnl/week');
    const d = await computeWeekData(owner.client as never, org, '2026-10-12', null);
    expect(d.version).toBe(3);
    expect(d.purchases).toBe('40');
    expect(d.notInFoodCost).toEqual({ alcohol: '0', nonFood: '64.99', taxAndFees: '0', unitemized: '5.2', billed: '110.19' });
  });

  it('a menu item built from parts, with a marinade attached to the chicken', async () => {
    // Oil $13/gal; marinade = 1 gal oil (batch $13.00), 1 batch per 40 lb of chicken.
    // Plate: 1 bun ($1.00 today) + 4 oz chicken ($1.00) + marinade share 13 x 0.25 lb / 40 lb = $0.08125.
    const oil = (await owner.client.from('ingredients').insert({ org_id: org, name: 'Oil', name_key: 'oil', dimension: 'volume' }).select('id').single()).data!.id;
    await purchase('2026-10-01', oil, 'OIL 1GAL', '13.00', '1', 'GAL', '0.00343423');
    const marinade = (await owner.client.rpc('save_recipe', { p_org: org, p_recipe: null as unknown as string,
      p_header: { name: 'Int marinade', name_key: 'int marinade', is_prep: true, yield_qty: '1', yield_unit: 'gal' },
      p_lines: [{ ingredient_id: oil, quantity: '1', unit: 'gal' }] })).data!;
    const { error: aErr } = await owner.client.from('ingredient_addons').insert({ org_id: org, ingredient_id: chicken, addon_recipe_id: marinade, covers_qty: 40, covers_unit: 'lb' });
    expect(aErr).toBeNull();
    const { data: itemId, error } = await owner.client.rpc('save_menu_item', { p_org: org, p_item: null as unknown as string,
      p_header: { name: 'Int chicken sandwich', name_key: 'int chicken sandwich', price: '9.00', category: '', active: true },
      p_lines: [{ ingredient_id: bun, quantity: '1', unit: 'ea' }, { ingredient_id: chicken, quantity: '4', unit: 'oz' }] });
    expect(error).toBeNull();
    const { loadCosting } = await import('@/lib/costing/context');
    const { costMenuItem, costRecipe } = await import('@/core/costing');
    const c = await loadCosting(owner.client as never, org, '2026-12-01');
    const mc = costMenuItem(c.menu.get(itemId!)!, c.ctx);
    expect(mc.complete).toBe(true);
    expect(mc.cost!.toFixed(2)).toBe('2.08');
    const plate = costRecipe(c.menu.get(itemId!)!.recipeId!, c.ctx);
    expect(plate.lines[1].addons![0].cost.toFixed(3)).toBe('0.081');
    expect(mc.foodCostPct!.toFixed(1)).toBe('23.1'); // 2.08125 / 9.00
  });

  it('fryer oil per order from oil changes, oil bought and fries sold', async () => {
    // Window: 56 days ending 2026-11-29. 35 lb fryer changed every 4 days -> 14 changes = 490 lb dumped.
    // Bought 600 lb at $1.00/lb -> top-off 110 lb. 1,600 fries x 6 oz = 600 lb fried -> 1 lb oil per lb fried
    // -> 6/16 lb oil per order = $0.375.
    const fryerOil = (await owner.client.from('ingredients').insert({ org_id: org, name: 'Fryer oil', name_key: 'fryer oil', dimension: 'mass' }).select('id').single()).data!.id;
    await purchase('2026-11-02', fryerOil, 'FRYER OIL 600LB', '600.00', '600', 'LB', '0.00220462');
    const { data: fries } = await owner.client.rpc('save_menu_item', { p_org: org, p_item: null as unknown as string,
      p_header: { name: 'Int fries', name_key: 'int fries', price: '4.00', category: '', active: true },
      p_lines: [{ ingredient_id: bun, quantity: '1', unit: 'ea' }] });
    const { data: fryer, error: fErr } = await owner.client.from('equipment').insert({ org_id: org, location_id: loc, kind: 'fryer', name: 'Int fryer',
      capacity_qty: 35, capacity_unit: 'lb', oil_ingredient_id: fryerOil, oil_type: 'canola', oil_density: 0.915, tracking: 'schedule', change_every_days: 4 }).select('id').single();
    expect(fErr).toBeNull();
    await owner.client.from('equipment_menu_items').insert({ org_id: org, equipment_id: fryer!.id, menu_item_id: fries!, fried_qty: 6, fried_unit: 'oz' });
    const db = await admin();
    const { data: imp } = await db.from('sales_imports').insert({ org_id: org, location_id: loc, file_name: 'fries.csv', file_sha256: 'b'.repeat(64), period_start: '2026-11-02', period_end: '2026-11-08', row_count: 1, net_sales: 6400 }).select('id').single();
    await db.from('sales_lines').insert({ org_id: org, import_id: imp!.id, location_id: loc, sale_date: '2026-11-05', item_name: 'Int fries', item_key: 'int fries', menu_item_id: fries, quantity: 1600, net_sales: 6400 });

    const { loadCosting } = await import('@/lib/costing/context');
    const { costMenuItem } = await import('@/core/costing');
    const c = await loadCosting(owner.client as never, org, '2026-11-29');
    const g = c.fryerOil.groups[0];
    expect(g.result.flags).toEqual([]);
    expect(g.result.dumpedG.dividedBy('453.59237').toFixed(3)).toBe('490.000');
    expect(g.result.boughtG.dividedBy('453.59237').toFixed(3)).toBe('600.000');
    const mc = costMenuItem(c.menu.get(fries!)!, c.ctx);
    expect(mc.oil!.toFixed(3)).toBe('0.375');
    expect(mc.complete).toBe(true);
  });

  it('a late invoice dated inside a frozen week is flagged as newer data', async () => {
    await purchase('2026-10-08', bun, 'BUN 60CT', '30.00', '60', 'EA', '0.50000000');
    const { getWeek } = await import('@/lib/pnl/freeze');
    const v = await getWeek(owner.client as never, org, WEEK, null, owner.id);
    expect(v.frozen).toBe(true);
    expect(v.newerData).toBe(true);
    expect(v.data.purchases).toBe('0'); // unchanged until recalculated
  });
});

// Stock going out on the real STAGING database: a synthetic restaurant buys chicken, sells some cases to a food
// truck, and the weekly P&L takes them off food purchases at what was paid. Everything is removed afterwards.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanup, loadEnv, makeUser } from './staging-env';

loadEnv();
async function admin() { const { adminClient } = await import('@/lib/supabase/admin'); return adminClient(); }
const WEEK = '2026-11-09'; // Mon Nov 9 – Sun Nov 15

let owner: { id: string; client: SupabaseClient }, org: string, loc: string, chicken: string, wine: string;

beforeAll(async () => {
  const db = await admin();
  owner = await makeUser('stockout');
  org = (await owner.client.rpc('create_organization', { p_name: 'Stock Out Int (synthetic)', p_location_name: 'Main' })).data;
  loc = (await db.from('locations').select('id').eq('org_id', org).single()).data!.id;
  chicken = (await db.from('ingredients').insert({ org_id: org, name: 'Int chicken (synthetic)', name_key: 'int chicken synthetic', dimension: 'mass', category: 'poultry' }).select('id').single()).data!.id;
  wine = (await db.from('ingredients').insert({ org_id: org, name: 'Int wine (synthetic)', name_key: 'int wine synthetic', dimension: 'volume', category: 'alcohol' }).select('id').single()).data!.id;
  // $1,000 of chicken at $0.005/g and $200 of wine at $0.02/ml, both approved Nov 10.
  const inv = (await db.from('invoices').insert({ org_id: org, location_id: loc, uploaded_by: owner.id, status: 'approved', invoice_date: '2026-11-10', supplier_name: 'Int Supply (synthetic)', total: '1200.00', approved_at: new Date().toISOString() } as never).select('id').single()).data!.id;
  await db.from('invoice_lines').insert([
    { org_id: org, invoice_id: inv, position: 0, kind: 'product', description: 'CHICKEN', quantity: '1', unit_price: '1000.00', line_total: '1000.00', category: 'poultry', ingredient_id: chicken, cost_per_base: '0.005' },
    { org_id: org, invoice_id: inv, position: 1, kind: 'product', description: 'WINE', quantity: '1', unit_price: '200.00', line_total: '200.00', category: 'alcohol', ingredient_id: wine, cost_per_base: '0.02' },
  ] as never);
  const imp = (await db.from('sales_imports').insert({ org_id: org, location_id: loc, file_name: 'int-out.csv', file_sha256: 'd'.repeat(64), period_start: WEEK, period_end: '2026-11-15', row_count: 1, net_sales: '4000' } as never).select('id').single()).data!.id;
  await db.from('sales_lines').insert({ org_id: org, import_id: imp, location_id: loc, sale_date: '2026-11-12', item_name: 'Int plate', item_key: 'int plate', quantity: '100', net_sales: '4000' } as never);
  // Out: 20,000 g chicken to the truck ($100 at cost), 1,000 ml wine ($20), an item never bought (no price, so not
  // taken off), and a removed entry that must not count.
  const never = (await db.from('ingredients').insert({ org_id: org, name: 'Int never bought (synthetic)', name_key: 'int never bought synthetic', dimension: 'mass', category: 'meat' }).select('id').single()).data!.id;
  const out = (ing: string, base: string, extra: object = {}) => ({ org_id: org, location_id: loc, ingredient_id: ing, out_date: '2026-11-13', quantity: '1', unit: 'g', base_qty: base, reason: 'sold', ...extra });
  const { error } = await owner.client.from('stock_out').insert([out(chicken, '20000'), out(wine, '1000'), out(never, '500'), out(chicken, '90000', { deleted_at: new Date().toISOString() })] as never);
  if (error) throw error;
});

afterAll(async () => { await cleanup(org ? [org] : [], owner ? [owner.id] : []); });

describe('stock going out in the weekly P&L (staging)', () => {
  it('takes it off food purchases at cost, bar items off the bar, and never guesses an unpriced one', async () => {
    const { computeWeekData } = await import('@/lib/pnl/week');
    const w = await computeWeekData(owner.client as never, org, WEEK, null);
    expect(w.stockOut).toEqual({ food: '100', alcohol: '20', nonFood: '0', count: 3, unpriced: 1 });
    expect(w.purchases).toBe('900'); // $1,000 chicken − $100 sold to the truck (the removed entry doesn't count)
    expect(w.notInFoodCost?.alcohol).toBe('180');
    expect(w.actualPct).toBe('22.5'); // 900 / 4,000
  });

  it('Spending “so far” totals use the same rules (food purchases − stock out, food sales only)', async () => {
    const { toDateResult } = await import('@/core/periods');
    const { splitStockOut } = await import('@/core/stockout');
    const [from, to] = [WEEK, '2026-11-15'];
    const [{ data: spend }, { data: sold }, { data: out }] = await Promise.all([
      owner.client.rpc('spending_by_month', { p_org: org, p_from: from, p_to: to }),
      owner.client.rpc('sales_by_month', { p_org: org, p_from: from, p_to: to }),
      owner.client.rpc('stock_out_valued', { p_org: org, p_from: from, p_to: to }),
    ]);
    const r = toDateResult({ categoryRows: spend ?? [], salesRows: sold ?? [], stockOutFood: splitStockOut((out ?? []).map((o: { category: string; not_food: boolean; value: string | null }) => ({ category: o.category, notFood: o.not_food, value: o.value }))).food });
    expect([r.foodCost?.toFixed(2), r.sales?.toFixed(2), r.left?.toFixed(2), r.pct?.toFixed(1), r.invoices]).toEqual(['900.00', '4000.00', '3100.00', '22.5', 1]);
    // A range with sales but no invoices: food cost unknown, not $0.
    const { data: none } = await owner.client.rpc('spending_by_month', { p_org: org, p_from: '2026-11-11', p_to: '2026-11-15' });
    const { data: sales2 } = await owner.client.rpc('sales_by_month', { p_org: org, p_from: '2026-11-11', p_to: '2026-11-15' });
    expect(toDateResult({ categoryRows: none ?? [], salesRows: sales2 ?? [], stockOutFood: new (await import('@/core/decimal')).Decimal(0) }).foodCost).toBeNull();
  });

  it('a stock-out change marks a frozen week as having newer data', async () => {
    const { latestDataChange } = await import('@/lib/pnl/week');
    const before = await latestDataChange(owner.client as never, org, WEEK);
    await new Promise((r) => setTimeout(r, 1100));
    const { data: row } = await owner.client.from('stock_out').select('id').eq('org_id', org).is('deleted_at', null).limit(1).single();
    await owner.client.from('stock_out').update({ deleted_at: new Date().toISOString() }).eq('id', row!.id);
    const after = await latestDataChange(owner.client as never, org, WEEK);
    expect(after && before && after > before).toBe(true);
  });
});

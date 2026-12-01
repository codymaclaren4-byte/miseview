// Square sales sync on the real STAGING database with a FAKE Square (no network calls to Square; synthetic data,
// cleaned up afterwards). Verifies: rows land per day, matched to the menu; paging; re-sync changes nothing;
// a day uploaded from a file wins; one sync at a time; revoked access → needs reconnecting.
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanup, loadEnv, makeUser } from './staging-env';

loadEnv();
process.env.SQUARE_APPLICATION_ID = 'sandbox-sq0idb-SYNTHETIC';
process.env.SQUARE_APPLICATION_SECRET = 'sandbox-sq0csb-SYNTHETIC';
process.env.SQUARE_ENVIRONMENT = 'sandbox';
process.env.POS_TOKEN_KEY = randomBytes(32).toString('base64');

let owner: { id: string; client: SupabaseClient };
let org: string, loc: string, conn: string, menuItem: string, d1: string, d2: string;
const usd = (c: number) => ({ amount: c, currency: 'USD' });
let orders: unknown[] = [];
let squareStatus = 200;
let catalog: unknown[] = [];
const searches: { cursor?: string; location_ids: string[]; query: { filter: { date_time_filter: { closed_at: { start_at: string } } } } }[] = [];

async function admin() { const { adminClient } = await import('@/lib/supabase/admin'); return adminClient(); }

beforeAll(async () => {
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url instanceof Request ? url.url : url);
    if (!u.startsWith('https://connect.squareupsandbox.com')) return realFetch(url, init);
    if (squareStatus !== 200) return new Response(JSON.stringify({ errors: [{ code: 'UNAUTHORIZED' }] }), { status: squareStatus });
    if (u.endsWith('/v2/orders/search')) {
      const body = JSON.parse(String(init?.body));
      searches.push(body);
      // Two pages to exercise the cursor.
      return body.cursor ? Response.json({ orders: orders.slice(1) }) : Response.json({ orders: orders.slice(0, 1), cursor: 'page2' });
    }
    if (u.includes('/v2/catalog/list')) return Response.json({ objects: catalog });
    return new Response('{}', { status: 404 });
  });

  owner = await makeUser('pos');
  org = (await owner.client.rpc('create_organization', { p_name: 'POS Int (synthetic)', p_location_name: 'Main' })).data;
  loc = (await owner.client.from('locations').select('id').eq('org_id', org).single()).data!.id;
  menuItem = (await owner.client.from('menu_items').insert({ org_id: org, name: 'Int Burger', name_key: 'int burger', price: 12 }).select('id').single()).data!.id;
  const { localDate } = await import('@/core/pos');
  const { addDays } = await import('@/core/costing');
  const today = localDate(new Date().toISOString(), 'America/New_York')!;
  d1 = addDays(today, -1); d2 = addDays(today, -10);
  const { seal } = await import('@/lib/pos/seal');
  const db = await admin();
  conn = (await db.from('pos_connections').insert({ org_id: org, provider: 'square', merchant_id: 'SYNTH-MERCHANT', merchant_name: 'Synthetic' }).select('id').single()).data!.id;
  await db.from('pos_tokens').insert({ connection_id: conn, access_token_enc: seal('synthetic-access'), refresh_token_enc: seal('synthetic-refresh'), expires_at: new Date(Date.now() + 20 * 864e5).toISOString() });
  await db.from('pos_location_links').insert({ connection_id: conn, org_id: org, location_id: loc, external_location_id: 'SYNTH-LOC', external_location_name: 'Main St' });
  const noon = (d: string) => `${d}T17:00:00Z`; // noon in New York
  catalog = [
    { type: 'ITEM', id: 'I1', item_data: { name: 'Int Burger', variations: [{ type: 'ITEM_VARIATION', item_variation_data: { name: 'Regular', pricing_type: 'FIXED_PRICING', price_money: usd(1350) } }] } },
    { type: 'ITEM', id: 'I2', item_data: { name: 'Int Salad', variations: [{ type: 'ITEM_VARIATION', item_variation_data: { name: 'Regular', pricing_type: 'FIXED_PRICING', price_money: usd(900) } }] } },
  ];
  orders = [
    { state: 'COMPLETED', closed_at: noon(d1), line_items: [{ name: 'Int Burger', variation_name: 'Regular', quantity: '2', gross_sales_money: usd(2400), total_discount_money: usd(200) }] },
    { state: 'COMPLETED', closed_at: noon(d1), line_items: [{ name: 'Int Burger', quantity: '1', gross_sales_money: usd(1200) }, { name: 'Gift Card', quantity: '1', item_type: 'GIFT_CARD', gross_sales_money: usd(2500) }] },
    { state: 'COMPLETED', closed_at: noon(d2), line_items: [{ name: 'Mystery Special', quantity: '4', gross_sales_money: usd(4000) }] },
  ];
});
afterAll(async () => { vi.unstubAllGlobals(); await cleanup([org].filter(Boolean), [owner?.id].filter(Boolean)); });

const lines = async () => (await (await admin()).from('sales_lines').select('sale_date, item_key, menu_item_id, quantity, net_sales, import_id').eq('org_id', org).order('sale_date').order('item_key')).data!;

describe('Square sales sync on staging (fake Square)', () => {
  it('pulls 8 weeks of item sales into per-day rows matched to the menu, across pages', async () => {
    const { syncOrg } = await import('@/lib/pos/sync');
    const r = await syncOrg(org);
    expect(r.ok).toBe(true);
    expect(searches.length).toBe(16); // 8 one-week pieces × 2 pages each
    expect(searches.filter((s) => s.cursor).length).toBe(8);
    expect(searches[0].location_ids).toEqual(['SYNTH-LOC']);
    const l = await lines();
    const burger = l.find((x) => x.sale_date === d1 && x.item_key === 'int burger')!;
    expect(Number(burger.quantity)).toBe(3);
    expect(Number(burger.net_sales)).toBe(34); // 24 − 2 + 12
    expect(burger.menu_item_id).toBe(menuItem);
    expect(l.find((x) => x.sale_date === d2)!.menu_item_id).toBeNull(); // waits on the Sales page to be matched
    const { data: gift } = await (await admin()).from('sales_item_settings').select('category').eq('org_id', org).eq('item_key', 'gift card').single();
    expect(gift!.category).toBe('not_sales');
    const { data: c } = await (await admin()).from('pos_connections').select('synced_through, sync_started_at, last_error').eq('id', conn).single();
    expect(c!.synced_through).not.toBeNull();
    expect(c!.sync_started_at).toBeNull();
    // Menu price follows Square (12 → 13.50); the salad is new on Square, so it's added and flagged (no parts yet).
    const { data: m } = await (await admin()).from('menu_items').select('price').eq('id', menuItem).single();
    expect(Number(m!.price)).toBe(13.5);
    const { data: c2 } = await (await admin()).from('pos_connections').select('menu_new_items, menu_prices_updated').eq('id', conn).single();
    expect(c2).toEqual({ menu_new_items: 1, menu_prices_updated: 1 });
    const { data: salad } = await (await admin()).from('menu_items').select('price, source, recipe_id, auto_added_at').eq('org_id', org).eq('name_key', 'int salad').single();
    expect(salad).toMatchObject({ source: 'square', recipe_id: null });
    expect(Number(salad!.price)).toBe(9);
    expect(salad!.auto_added_at).not.toBeNull();
  });

  it('a re-sync with the same data changes nothing (frozen weeks stay quiet)', async () => {
    const before = (await lines()).map((x) => x.import_id).sort();
    const { syncOrg } = await import('@/lib/pos/sync');
    const r = await syncOrg(org);
    expect(r.ok && r.changedDays).toBe(0);
    expect((await lines()).map((x) => x.import_id).sort()).toEqual(before);
  });

  it('a day uploaded from a file wins over Square', async () => {
    const db = await admin();
    const { data: imp } = await db.from('sales_imports').insert({ org_id: org, location_id: loc, file_name: 'upload.csv', file_sha256: randomBytes(32).toString('hex'), period_start: d1, period_end: d1, row_count: 1, net_sales: 99 }).select('id').single();
    await db.from('sales_lines').insert({ org_id: org, import_id: imp!.id, location_id: loc, sale_date: d1, item_name: 'Int Burger', item_key: 'int burger', menu_item_id: menuItem, quantity: 9, net_sales: 99 });
    const { syncOrg } = await import('@/lib/pos/sync');
    const r = await syncOrg(org);
    expect(r.ok && r.skippedFileDays).toBe(1);
    const day1 = (await lines()).filter((x) => x.sale_date === d1);
    expect(day1.map((x) => Number(x.net_sales))).toEqual([99]); // only the file's row; Square's day was removed
  });

  it('only one sync runs at a time', async () => {
    const db = await admin();
    await db.from('pos_connections').update({ sync_started_at: new Date().toISOString() }).eq('id', conn);
    const { syncOrg } = await import('@/lib/pos/sync');
    const r = await syncOrg(org);
    expect(r.ok).toBe(false);
    await db.from('pos_connections').update({ sync_started_at: null }).eq('id', conn);
  });

  it('a tight time budget stops after a week and continues next time', async () => {
    const db = await admin();
    await db.from('pos_connections').update({ synced_through: null }).eq('id', conn);
    const { syncOrg } = await import('@/lib/pos/sync');
    const r = await syncOrg(org, { budgetMs: 3_000 }); // room for about one week
    expect(r.ok && r.partial).toBe(true);
    const { data: c } = await db.from('pos_connections').select('synced_through').eq('id', conn).single();
    expect(c!.synced_through).not.toBeNull();
    const r2 = await syncOrg(org);
    expect(r2.ok && r2.partial).toBe(false);
  });

  it('days of a deleted file come back from Square on the next sync', async () => {
    const db = await admin();
    const { data: f } = await db.from('sales_imports').insert({ org_id: org, location_id: loc, file_name: 'old.csv', file_sha256: randomBytes(32).toString('hex'), period_start: d2, period_end: d2, row_count: 0, net_sales: 0 }).select('id').single();
    await db.rpc('drop_pos_days', { p_org: org, p_location: loc, p_from: d2, p_to: d2 });
    const has = async () => (await lines()).some((x) => x.sale_date === d2);
    expect(await has()).toBe(false);
    await db.from('sales_imports').delete().eq('id', f!.id);
    await db.from('pos_connections').update({ resync_from: d2 }).eq('id', conn); // what deleting the file on the Sales page does
    const { syncOrg } = await import('@/lib/pos/sync');
    expect((await syncOrg(org)).ok).toBe(true);
    expect(await has()).toBe(true);
    const { data: c } = await db.from('pos_connections').select('resync_from').eq('id', conn).single();
    expect(c!.resync_from).toBeNull();
  });

  it('an inactive location gets no new sales', async () => {
    const db = await admin();
    await db.from('locations').update({ active: false }).eq('id', loc);
    const { syncOrg } = await import('@/lib/pos/sync');
    const r = await syncOrg(org);
    expect(r.ok).toBe(false);
    await db.from('locations').update({ active: true }).eq('id', loc);
  });

  it('after a failed sync, automatic retries wait 30 minutes', async () => {
    const { isDue } = await import('@/lib/pos/sync');
    const now = Date.now();
    expect(isDue({ last_sync_at: null, last_attempt_at: new Date(now - 60_000).toISOString() }, now)).toBe(false);
    expect(isDue({ last_sync_at: null, last_attempt_at: new Date(now - 31 * 60_000).toISOString() }, now)).toBe(true);
    expect(isDue({ last_sync_at: new Date(now - 60_000).toISOString(), last_attempt_at: null }, now)).toBe(false);
  });

  it('revoked Square access marks the connection for reconnecting and keeps earlier sales', async () => {
    const before = (await lines()).length;
    squareStatus = 401;
    const { syncOrg } = await import('@/lib/pos/sync');
    const r = await syncOrg(org);
    expect(r.ok).toBe(false);
    const { data: c } = await (await admin()).from('pos_connections').select('status, last_error').eq('id', conn).single();
    expect(c!.status).toBe('needs_reconnect');
    expect((await lines()).length).toBe(before);
  });
});

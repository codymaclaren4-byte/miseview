// Toast sales + menu sync on the real STAGING database with a FAKE Toast (no calls to Toast; synthetic data,
// cleaned up afterwards). Verifies: the restaurant's key is used to sign in; orders per business day become
// sales rows; the price reading is chosen from the check totals; data that doesn't add up imports nothing;
// new menu items are added and flagged; a sold item that was unmatched gets matched once its menu item exists.
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanup, loadEnv, makeUser } from './staging-env';

loadEnv();
process.env.POS_TOKEN_KEY = randomBytes(32).toString('base64');
const HOST = 'https://ws-api.toasttab.com';
const GUID = '11111111-2222-3333-4444-555555555555';

let owner: { id: string; client: SupabaseClient };
let org: string, loc: string, conn: string, d1: string, bd1: string;
let orderAmountsAddUp = true;
const logins: unknown[] = [];

async function admin() { const { adminClient } = await import('@/lib/supabase/admin'); return adminClient(); }

beforeAll(async () => {
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url instanceof Request ? url.url : url);
    if (!u.startsWith(HOST)) return realFetch(url, init);
    const path = new URL(u).pathname;
    if (path === '/authentication/v1/authentication/login') { logins.push(JSON.parse(String(init?.body))); return Response.json({ token: { accessToken: 'synthetic-bearer', expiresIn: 86400 }, status: 'SUCCESS' }); }
    const h = new Headers(init?.headers);
    if (h.get('Toast-Restaurant-External-ID') !== GUID) return new Response('{}', { status: 403 });
    if (path === '/orders/v2/ordersBulk') {
      const q = new URL(u).searchParams;
      if (q.get('businessDate') !== bd1 || q.get('page') !== '1') return Response.json([]);
      const amt = (x: number) => (orderAmountsAddUp ? x : x + 7);
      return Response.json([
        { guid: 'o1', businessDate: Number(bd1), checks: [{ amount: amt(24), selections: [{ displayName: 'Toast Burger', quantity: 2, price: 24 }] }] },
        { guid: 'o2', businessDate: Number(bd1), checks: [{ amount: amt(9), selections: [{ displayName: 'Toast Fries', quantity: 3, price: 9 }] }] },
        { guid: 'o3', businessDate: Number(bd1), checks: [{ amount: amt(12), selections: [{ displayName: 'Toast Burger', quantity: 1, price: 12 }, { displayName: 'Toast Steak', quantity: 1, price: 30, voided: true }] }] },
      ]);
    }
    if (path === '/menus/v2/menus') {
      return Response.json({ menus: [{ name: 'Dinner', menuGroups: [{ name: 'Mains', menuItems: [
        { name: 'Toast Burger', price: 12, pricingStrategy: 'BASE_PRICE' }, { name: 'Toast Fries', price: 3, pricingStrategy: 'BASE_PRICE' },
        { name: 'Toast Market Fish', price: 0, pricingStrategy: 'OPEN_PRICE' }, { name: 'Toast Logo Tee', price: 25, pricingStrategy: 'BASE_PRICE' },
      ] }] }] });
    }
    return new Response('{}', { status: 404 });
  });

  owner = await makeUser('toast');
  org = (await owner.client.rpc('create_organization', { p_name: 'Toast Int (synthetic)', p_location_name: 'Main' })).data;
  loc = (await owner.client.from('locations').select('id').eq('org_id', org).single()).data!.id;
  const { localDate } = await import('@/core/pos');
  const { addDays } = await import('@/core/costing');
  d1 = addDays(localDate(new Date().toISOString(), 'America/New_York')!, -1);
  bd1 = d1.replaceAll('-', '');
  const { seal } = await import('@/lib/pos/seal');
  const db = await admin();
  conn = (await db.from('pos_connections').insert({ org_id: org, provider: 'toast', merchant_id: 'synthetic-client', merchant_name: 'Toast' }).select('id').single()).data!.id;
  await db.from('pos_tokens').insert({ connection_id: conn, access_token_enc: seal(JSON.stringify({ host: HOST, clientId: 'synthetic-client', clientSecret: 'synthetic-secret' })), refresh_token_enc: seal(''), expires_at: null });
  await db.from('pos_location_links').insert({ connection_id: conn, org_id: org, location_id: loc, external_location_id: GUID, external_location_name: 'Main (synthetic)' });
  await db.from('sales_item_settings').insert({ org_id: org, item_key: 'toast logo tee', category: 'not_sales' });
});
afterAll(async () => { vi.unstubAllGlobals(); await cleanup([org].filter(Boolean), [owner?.id].filter(Boolean)); });

const lines = async () => (await (await admin()).from('sales_lines').select('sale_date, item_key, menu_item_id, quantity, net_sales').eq('org_id', org).order('item_key')).data!;

describe('Toast sync on staging (fake Toast)', () => {
  it('refuses to import when Toast’s amounts don’t add up to the check totals', async () => {
    orderAmountsAddUp = false;
    const { syncConnection } = await import('@/lib/pos/sync');
    const r = await syncConnection(conn, { budgetMs: 60_000 });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/don’t add up/);
    expect(await lines()).toHaveLength(0);
    await (await admin()).from('pos_connections').update({ last_error: null, last_attempt_at: null }).eq('id', conn);
    orderAmountsAddUp = true;
  });

  it('signs in with the restaurant’s key and imports the business day’s item sales', async () => {
    const { syncConnection } = await import('@/lib/pos/sync');
    const r = await syncConnection(conn, { budgetMs: 60_000 });
    expect(r.ok).toBe(true);
    expect(logins[0]).toEqual({ clientId: 'synthetic-client', clientSecret: 'synthetic-secret', userAccessType: 'TOAST_MACHINE_CLIENT' });
    const l = (await lines()).filter((x) => x.sale_date === d1);
    expect(l.map((x) => [x.item_key, Number(x.quantity), Number(x.net_sales)])).toEqual([['toast burger', 3, 36], ['toast fries', 3, 9]]);
    const { data: c } = await (await admin()).from('pos_connections').select('price_mode').eq('id', conn).single();
    expect(c!.price_mode).toBe('line');
  });

  it('adds new Toast menu items automatically, flagged, and matches their past sales', async () => {
    const { data: items } = await (await admin()).from('menu_items').select('id, name_key, price, source, recipe_id').eq('org_id', org).order('name_key');
    expect(items!.map((i) => [i.name_key, i.price === null ? null : Number(i.price), i.source, i.recipe_id])).toEqual([
      ['toast burger', 12, 'toast', null], ['toast fries', 3, 'toast', null], ['toast market fish', null, 'toast', null],
    ]);
    const burgerId = items!.find((i) => i.name_key === 'toast burger')!.id;
    expect((await lines()).find((x) => x.item_key === 'toast burger')!.menu_item_id).toBe(burgerId);
  });

  it('never adds an item marked “not food sales”, and a deleted auto-added item doesn’t come back', async () => {
    const db = await admin();
    const keys = async () => ((await db.from('menu_items').select('name_key').eq('org_id', org)).data ?? []).map((x) => x.name_key).sort();
    expect(await keys()).not.toContain('toast logo tee');
    await db.from('menu_items').delete().eq('org_id', org).eq('name_key', 'toast market fish');
    await db.from('pos_connections').update({ menu_synced_at: null, last_sync_at: null }).eq('id', conn);
    const { syncConnection } = await import('@/lib/pos/sync');
    expect((await syncConnection(conn, { budgetMs: 60_000 })).ok).toBe(true);
    expect(await keys()).toEqual(['toast burger', 'toast fries']);
  });
});

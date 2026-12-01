// Deleting a restaurant removes its stored files and all its rows (STAGING, synthetic, cleaned up).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanup, loadEnv, makeUser } from './staging-env';

loadEnv();
let owner: { id: string; client: SupabaseClient };
let org: string;
async function admin() { const { adminClient } = await import('@/lib/supabase/admin'); return adminClient(); }

beforeAll(async () => {
  owner = await makeUser('account');
  org = (await owner.client.rpc('create_organization', { p_name: 'Account Int (synthetic)', p_location_name: 'Main' })).data;
});
afterAll(async () => { await cleanup([org].filter(Boolean), [owner?.id].filter(Boolean)); });

describe('restaurant deletion (staging)', () => {
  it('removes the restaurant’s files from storage', async () => {
    const store = (await admin()).storage.from('invoices');
    await store.upload(`${org}/synthetic-invoice/page1.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { contentType: 'image/jpeg' });
    expect((await store.list(`${org}/synthetic-invoice`)).data?.length).toBe(1);
    const { removeFiles } = await import('@/lib/account/files');
    await removeFiles('invoices', org);
    expect((await store.list(`${org}/synthetic-invoice`)).data?.length ?? 0).toBe(0);
  });

  it('the owner can delete the restaurant; its data goes with it', async () => {
    await owner.client.from('ingredients').insert({ org_id: org, name: 'Salt', name_key: 'salt', dimension: 'mass' });
    const { data, error } = await owner.client.from('organizations').delete().eq('id', org).select('id');
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    const db = await admin();
    expect((await db.from('ingredients').select('id').eq('org_id', org)).data).toHaveLength(0);
    expect((await db.from('subscriptions').select('org_id').eq('org_id', org)).data).toHaveLength(0);
  });
});

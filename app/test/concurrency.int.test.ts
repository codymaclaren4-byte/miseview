// "Last save wins" protection on the real STAGING database (synthetic; cleaned up).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanup, loadEnv, makeUser } from './staging-env';

loadEnv();
let owner: { id: string; client: SupabaseClient };
let org: string, recipe: string;

beforeAll(async () => {
  owner = await makeUser('conflict');
  org = (await owner.client.rpc('create_organization', { p_name: 'Conflict Int (synthetic)', p_location_name: 'Main' })).data;
  recipe = (await owner.client.from('recipes').insert({ org_id: org, name: 'Sauce', name_key: 'sauce', yield_qty: 1, yield_unit: 'portion' }).select('id').single()).data!.id;
});
afterAll(async () => { await cleanup([org].filter(Boolean), [owner?.id].filter(Boolean)); });

describe('edit conflicts (staging)', () => {
  it('a save from an older copy is detected; a save from the latest copy is not', async () => {
    const { changedSince } = await import('@/lib/concurrency');
    const { data: first } = await owner.client.from('recipes').select('updated_at').eq('id', recipe).single();
    expect(await changedSince(owner.client as never, 'recipes', recipe, first!.updated_at)).toBe(false);
    await new Promise((r) => setTimeout(r, 1100));
    await owner.client.from('recipes').update({ notes: 'changed by someone else' }).eq('id', recipe); // the other person saves
    expect(await changedSince(owner.client as never, 'recipes', recipe, first!.updated_at)).toBe(true); // our old copy: refused
    const { data: latest } = await owner.client.from('recipes').select('updated_at').eq('id', recipe).single();
    expect(await changedSince(owner.client as never, 'recipes', recipe, latest!.updated_at)).toBe(false);
  });
});

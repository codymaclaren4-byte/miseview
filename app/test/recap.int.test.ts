// Weekly recap on the real STAGING database: a synthetic restaurant with one dish, two beef purchases and a week of
// sales; the Monday email job run for that restaurant only, with Postmark intercepted (nothing is really sent).
// Everything is removed afterwards.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanup, loadEnv, makeUser } from './staging-env';
import { addDays } from '@/core/costing';

loadEnv();
async function admin() { const { adminClient } = await import('@/lib/supabase/admin'); return adminClient(); }

let owner: { id: string; client: SupabaseClient }, manager: typeof owner, employee: typeof owner;
let org: string, weekStart: string, ownerEmail: string, lastDaySale: Record<string, unknown>;
const sent: { To: string; Subject: string; TextBody: string; Headers?: { Name: string; Value: string }[] }[] = [];
let postmarkStatus = 200;
const realFetch = globalThis.fetch;
const saved = { token: process.env.POSTMARK_SERVER_TOKEN, from: process.env.EMAIL_FROM };
const MONDAY_8AM_NY = new Date('2026-11-30T13:00:00Z');
const run = async (now = MONDAY_8AM_NY) => (await import('@/lib/recap/send')).sendDueRecaps(Date.now() + 60_000, { now, only: [org] });
const claims = async () => ((await (await admin()).from('recap_emails').select('user_id').eq('org_id', org).eq('week_start', weekStart)).data ?? []).map((r) => r.user_id);

beforeAll(async () => {
  const db = await admin();
  owner = await makeUser('recap-owner'); manager = await makeUser('recap-mgr'); employee = await makeUser('recap-emp');
  ownerEmail = (await db.auth.admin.getUserById(owner.id)).data.user!.email!;
  org = (await owner.client.rpc('create_organization', { p_name: 'Recap Int (synthetic)', p_location_name: 'Main', p_timezone: 'America/New_York' })).data;
  await db.from('memberships').insert([{ org_id: org, user_id: manager.id, role: 'manager' }, { org_id: org, user_id: employee.id, role: 'employee' }]);
  await db.from('subscriptions').update({ status: 'beta' }).eq('org_id', org);
  await db.from('profiles').update({ weekly_recap_email: false }).eq('id', manager.id); // this manager turned it off
  const { recapWeekFor } = await import('@/lib/recap/schedule');
  weekStart = recapWeekFor('2026-11-30', 1); // the week a Monday Nov 30 email covers: Nov 23–29
  const loc = (await db.from('locations').select('id').eq('org_id', org).single()).data!.id;
  const beef = (await db.from('ingredients').insert({ org_id: org, name: 'Int beef (synthetic)', name_key: 'int beef synthetic', dimension: 'mass', category: 'meat' }).select('id').single()).data!.id;
  // 200 g a burger; beef $0.008/g eight weeks before the week ended, $0.01/g in the week (+25%).
  const buy = async (date: string, cpb: string, total: string) => {
    const inv = (await db.from('invoices').insert({ org_id: org, location_id: loc, uploaded_by: owner.id, status: 'approved', invoice_date: date, supplier_name: 'Int Meats (synthetic)', total, approved_at: new Date().toISOString() } as never).select('id').single()).data!.id;
    await db.from('invoice_lines').insert({ org_id: org, invoice_id: inv, position: 0, kind: 'product', description: 'BEEF', quantity: '1', unit_price: total, line_total: total, category: 'meat', ingredient_id: beef, cost_per_base: cpb } as never);
  };
  await buy(addDays(weekStart, -60), '0.008', '40.00');
  await buy(addDays(weekStart, 1), '0.01', '50.00');
  const { data: item, error } = await owner.client.rpc('save_menu_item', { p_org: org, p_item: null as unknown as string,
    p_header: { name: 'Int Burger', name_key: 'int burger', price: '10', category: '', active: true }, p_lines: [{ ingredient_id: beef, quantity: '200', unit: 'g' }] });
  if (error) throw error;
  const imp = (await db.from('sales_imports').insert({ org_id: org, location_id: loc, file_name: 'int-recap.csv', file_sha256: 'c'.repeat(64), period_start: weekStart, period_end: addDays(weekStart, 6), row_count: 1, net_sales: '1000' } as never).select('id').single()).data!.id;
  await db.from('sales_lines').insert({ org_id: org, import_id: imp, location_id: loc, sale_date: addDays(weekStart, 2), item_name: 'Int Burger', item_key: 'int burger', menu_item_id: item, quantity: '60', net_sales: '600' } as never);
  lastDaySale = { org_id: org, import_id: imp, location_id: loc, sale_date: addDays(weekStart, 6), item_name: 'Int Burger', item_key: 'int burger', menu_item_id: item, quantity: '40', net_sales: '400' };

  process.env.POSTMARK_SERVER_TOKEN = 'int-test-not-a-real-token';
  process.env.EMAIL_FROM = 'recap@example.test';
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).startsWith('https://api.postmarkapp.com/')) {
      if (postmarkStatus === 200) sent.push(JSON.parse(String(init?.body)));
      return new Response('{}', { status: postmarkStatus });
    }
    return realFetch(url, init);
  }) as typeof fetch;
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  process.env.POSTMARK_SERVER_TOKEN = saved.token; process.env.EMAIL_FROM = saved.from;
  if (!saved.token) delete process.env.POSTMARK_SERVER_TOKEN;
  if (!saved.from) delete process.env.EMAIL_FROM;
  await cleanup(org ? [org] : [], [owner?.id, manager?.id, employee?.id].filter(Boolean) as string[]);
});

describe('weekly recap email (staging)', () => {
  it('on Monday it waits while the week’s last day has no sales yet (the Sunday file may still come)', async () => {
    expect(await run()).toEqual({ sent: 0, failed: 0, waiting: 1 });
    expect(sent).toHaveLength(0);
    await (await admin()).from('sales_lines').insert(lastDaySale as never);
  });

  it('emails the owner on Monday morning; not the manager who turned it off, never employees', async () => {
    const r = await run();
    expect(r).toEqual({ sent: 1, failed: 0, waiting: 0 });
    expect(sent.map((m) => m.To)).toEqual([ownerEmail]);
    expect(sent[0].Subject).toMatch(/^Recap Int \(synthetic\): food cost 5.0% last week/); // $50 bought / $1,000 food sales
    expect(sent[0].TextBody).toContain('$40 a week: Int beef (synthetic): price up 25.0% since');
    expect(sent[0].Headers?.find((h) => h.Name === 'List-Unsubscribe')?.Value).toMatch(/\/api\/recap\/unsubscribe\?u=/);
    expect(await claims()).toEqual([owner.id]);
  });

  it('never sends the same week twice', async () => {
    expect(await run()).toEqual({ sent: 0, failed: 0, waiting: 0 });
    expect(sent).toHaveLength(1);
  });

  it('a failed send is retried next time (the claim is released)', async () => {
    await (await admin()).from('recap_emails').delete().eq('org_id', org);
    postmarkStatus = 500;
    expect(await run()).toEqual({ sent: 0, failed: 1, waiting: 0 });
    expect(await claims()).toEqual([]);
    postmarkStatus = 200;
  });

  it('a send cut off mid-way is retried after 15 minutes', async () => {
    const db = await admin();
    await db.from('recap_emails').delete().eq('org_id', org);
    await db.from('recap_emails').insert({ org_id: org, week_start: weekStart, user_id: owner.id, status: 'sending', sent_at: new Date(Date.now() - 5 * 60_000).toISOString() });
    expect(await run()).toEqual({ sent: 0, failed: 0, waiting: 0 }); // 5 minutes: maybe still sending, leave it
    await db.from('recap_emails').update({ sent_at: new Date(Date.now() - 20 * 60_000).toISOString() }).eq('org_id', org);
    expect(await run()).toEqual({ sent: 1, failed: 0, waiting: 0 });
    expect((await db.from('recap_emails').select('status').eq('org_id', org).single()).data!.status).toBe('sent');
  });

  it('isn’t due on a Wednesday', async () => {
    expect(await run(new Date('2026-12-02T15:00:00Z'))).toEqual({ sent: 0, failed: 0, waiting: 0 });
  });

  it('the recap is stored once the week is final, readable by the owner and not by employees', async () => {
    const own = await owner.client.from('weekly_recaps').select('data').eq('org_id', org).eq('week_start', weekStart).maybeSingle();
    expect((own.data?.data as { items: { title: string }[] } | undefined)?.items[0].title).toMatch(/^Int beef \(synthetic\): price up 25\.0%/);
    const emp = await employee.client.from('weekly_recaps').select('data').eq('org_id', org);
    expect(emp.data).toEqual([]);
  });
});

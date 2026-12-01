// Invoice pipeline against the real STAGING Supabase (storage, RLS, server processing),
// with the AI step replaced by a fixed synthetic answer, so no AI spending.
// Run: RUN_INTEGRATION=1 npx vitest run test/pipeline.int.test.ts
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanup, loadEnv, makeUser } from './staging-env';
import { syntheticInvoicePdf } from './synthetic-invoice';

loadEnv();

const line = (o: Record<string, unknown>) => ({
  kind: 'product', item_code: null, quantity_unit: 'CS', pack_text: null, pack_count: null, pack_size: null, pack_unit: null,
  catch_weight: false, confidence: 'high', ...o,
});
const FAKE = {
  is_invoice: true, not_invoice_reason: null, supplier_name: 'Sample Produce & Supply Co. (synthetic)', invoice_number: 'T-1001',
  invoice_date: '2026-11-28', due_date: null, currency: 'USD', subtotal: '388.20', tax: '0.00', total: '400.20', reading_notes: null,
  lines: [
    line({ description: 'CANOLA OIL CLEAR FRY', quantity: '2', unit_price: '52.00', line_total: '104.00', pack_text: '4/1 GAL', pack_count: '4', pack_size: '1', pack_unit: 'GAL' }),
    line({ description: 'FLOUR ALL PURPOSE', quantity: '1', quantity_unit: 'BAG', unit_price: '31.60', line_total: '31.60', pack_text: '50 LB', pack_size: '50', pack_unit: 'LB' }),
    line({ description: 'CHICKEN BREAST BNLS SKNLS', quantity: '11.38', quantity_unit: 'LB', unit_price: '4.89', line_total: '55.65', catch_weight: true }),
    line({ description: 'TOMATO DICED IN JUICE', quantity: '3', unit_price: '38.25', line_total: '114.75', pack_text: '6/#10', pack_count: '6', pack_size: '1', pack_unit: '#10 CAN' }),
    // Deliberately inconsistent: 2 x 41.10 = 82.20, but the "printed" total says 85.20
    line({ description: 'EGGS LARGE GRADE A', quantity: '2', unit_price: '41.10', line_total: '85.20', pack_text: '15 DZ', pack_size: '15', pack_unit: 'DZ' }),
    line({ kind: 'fee', description: 'FUEL SURCHARGE', quantity: null, quantity_unit: null, unit_price: null, line_total: '12.00' }),
  ],
};

// Mock AI: fixed answer; tracks how many reads run at once; can simulate a busy service.
const mockState = { inFlight: 0, maxInFlight: 0, busyTimes: 0 };
vi.mock('@/lib/invoices/extract', () => ({
  AI_CONFIG: { model: 'mock', inputUsdPerMTok: 4, outputUsdPerMTok: 20 },
  extractInvoice: vi.fn(async () => {
    mockState.inFlight++;
    mockState.maxInFlight = Math.max(mockState.maxInFlight, mockState.inFlight);
    try {
      await new Promise((r) => setTimeout(r, 150));
      if (mockState.busyTimes > 0) { mockState.busyTimes--; throw Object.assign(new Error('overloaded'), { status: 529 }); }
      return { invoice: FAKE, usage: { inputTokens: 3000, outputTokens: 900, costUsd: 0.03 }, model: 'mock' };
    } finally { mockState.inFlight--; }
  }),
  ExtractionError: class extends Error {},
  NotConfiguredError: class extends Error {},
}));

let owner: { id: string; client: SupabaseClient };
let outsider: { id: string; client: SupabaseClient };
let org: string, otherOrg: string, loc: string;
const pdf = await syntheticInvoicePdf({ invoiceNumber: 'T-1001' });

async function newUploadedInvoice(client: SupabaseClient, uid: string, file = pdf) {
  const { data: inv, error } = await client.from('invoices').insert({ org_id: org, location_id: loc, uploaded_by: uid, status: 'uploading' }).select('id').single();
  if (error) throw error;
  const { error: upErr } = await client.storage.from('invoices').upload(`${org}/${inv.id}/0.pdf`, file, { contentType: 'application/pdf' });
  if (upErr) throw upErr;
  return inv.id as string;
}

beforeAll(async () => {
  owner = await makeUser('owner');
  outsider = await makeUser('outsider');
  org = (await owner.client.rpc('create_organization', { p_name: 'Pipeline Test (synthetic)', p_location_name: 'Main' })).data;
  otherOrg = (await outsider.client.rpc('create_organization', { p_name: 'Outsider (synthetic)', p_location_name: 'Main' })).data;
  // A paying restaurant: new ones have no access (and no AI reading) until the card-required trial starts.
  { const { adminClient } = await import('@/lib/supabase/admin'); await adminClient().from('subscriptions').update({ status: 'active' }).eq('org_id', org); }
  loc = (await owner.client.from('locations').select('id').eq('org_id', org).single()).data!.id;
});
afterAll(async () => { await cleanup([org, otherOrg].filter(Boolean), [owner?.id, outsider?.id].filter(Boolean)); });

describe('invoice pipeline (staging, mocked AI)', () => {
  let invId: string;

  it('storage: owner uploads into their invoice folder; outsiders cannot read or write it', async () => {
    invId = await newUploadedInvoice(owner.client, owner.id);
    const { error: readErr, data } = await outsider.client.storage.from('invoices').download(`${org}/${invId}/0.pdf`);
    expect(data).toBeNull();
    expect(readErr).toBeTruthy();
    const { error: writeErr } = await outsider.client.storage.from('invoices').upload(`${org}/${invId}/1.pdf`, pdf, { contentType: 'application/pdf' });
    expect(writeErr).toBeTruthy();
    const { error: badName } = await owner.client.storage.from('invoices').upload(`${org}/${invId}/x.html`, Buffer.from('<h1>x</h1>'), { contentType: 'text/html' });
    expect(badName).toBeTruthy();
  });

  it('register + process: files verified, AI output checked by the decimal engine, stored for review', async () => {
    const { registerUploadedFiles, processInvoice } = await import('@/lib/invoices/process');
    await registerUploadedFiles(invId, org);
    await processInvoice(invId);

    const { data: inv } = await owner.client.from('invoices').select('*').eq('id', invId).single();
    expect(inv.status).toBe('needs_review');
    expect(inv.page_count).toBe(1);
    expect(String(inv.total)).toBe('400.2');
    expect(inv.supplier_id).toBeTruthy();
    // Line sum is 391.20 (because of the wrong egg line) vs printed subtotal 388.20
    expect(inv.flags).toContain('subtotal_mismatch');

    const { data: lines } = await owner.client.from('invoice_lines').select('description, flags, edited, unit_price, kind').eq('invoice_id', invId).order('position');
    expect(lines).toHaveLength(6);
    expect(lines!.find((l) => l.description.startsWith('EGGS'))!.flags).toContain('math_mismatch');
    expect(lines!.find((l) => l.description.startsWith('CANOLA'))!.flags).toEqual([]);
    expect(lines!.find((l) => l.description.startsWith('TOMATO'))!.flags).toContain('unknown_pack'); // "#10 CAN" isn't a measurable unit
    expect(lines!.every((l) => l.edited === false)).toBe(true);

    const { data: usage } = await owner.client.from('ai_usage').select('pages, cost_usd').eq('org_id', org);
    expect(usage).toEqual([{ pages: 1, cost_usd: 0.03 }]);
  });

  it('outsider sees nothing of it', async () => {
    const { data } = await outsider.client.from('invoices').select('id').eq('org_id', org);
    expect(data).toEqual([]);
    const { data: l } = await outsider.client.from('invoice_lines').select('id').eq('invoice_id', invId);
    expect(l).toEqual([]);
  });

  it('a person fixes the egg line; flags are recomputed and the line is marked edited', async () => {
    const { recheckInvoice } = await import('@/lib/invoices/process');
    const { data: egg } = await owner.client.from('invoice_lines').select('id').eq('invoice_id', invId).like('description', 'EGGS%').single();
    const { error } = await owner.client.from('invoice_lines').update({ line_total: '82.20' as unknown as number }).eq('id', egg!.id);
    expect(error).toBeNull();
    await recheckInvoice(invId);
    const { data: after } = await owner.client.from('invoice_lines').select('flags, edited').eq('id', egg!.id).single();
    expect(after).toEqual({ flags: [], edited: true });
    const { data: inv } = await owner.client.from('invoices').select('flags').eq('id', invId).single();
    expect(inv!.flags).toEqual([]);
  });

  it('the same file uploaded again is flagged as a possible duplicate', async () => {
    const { registerUploadedFiles, processInvoice } = await import('@/lib/invoices/process');
    const dup = await newUploadedInvoice(owner.client, owner.id);
    await registerUploadedFiles(dup, org);
    await processInvoice(dup);
    const { data } = await owner.client.from('invoices').select('flags, duplicate_of, status').eq('id', dup).single();
    expect(data!.status).toBe('needs_review');
    expect(data!.flags).toContain('possible_duplicate');
    expect(data!.duplicate_of).toBe(invId);
  });

  it('approval locks the invoice', async () => {
    const { error } = await owner.client.rpc('approve_invoice', { p_invoice: invId });
    expect(error).toBeNull();
    const { data: upd } = await owner.client.from('invoices').update({ total: 1 }).eq('id', invId).select('id');
    expect(upd).toEqual([]);
  });

  it('busy AI service: invoice goes back to the queue with a delay, then succeeds', async () => {
    const { registerUploadedFiles, processInvoice, drainQueue } = await import('@/lib/invoices/process');
    const other = await syntheticInvoicePdf({ invoiceNumber: 'T-BUSY' });
    const id = await newUploadedInvoice(owner.client, owner.id, other);
    await registerUploadedFiles(id, org);
    mockState.busyTimes = 1;
    await processInvoice(id);
    let { data } = await owner.client.from('invoices').select('status, attempts, next_attempt_at').eq('id', id).single();
    expect(data!.status).toBe('queued');
    expect(data!.attempts).toBe(1);
    expect(new Date(data!.next_attempt_at!).getTime()).toBeGreaterThan(Date.now());
    await drainQueue(org); // not due yet: must not run
    ({ data } = await owner.client.from('invoices').select('status, attempts, next_attempt_at').eq('id', id).single());
    expect(data!.status).toBe('queued');
    const { adminClient } = await import('@/lib/supabase/admin');
    await adminClient().from('invoices').update({ next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('id', id);
    await drainQueue(org);
    ({ data } = await owner.client.from('invoices').select('status, attempts').eq('id', id).single());
    expect(data).toEqual({ status: 'needs_review', attempts: 2 });
  });

  it('bulk: 7 invoices are read with at most 3 at a time', async () => {
    const { registerUploadedFiles, drainQueue, QUEUE } = await import('@/lib/invoices/process');
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      const id = await newUploadedInvoice(owner.client, owner.id, await syntheticInvoicePdf({ invoiceNumber: `BULK-${i}` }));
      await registerUploadedFiles(id, org);
      ids.push(id);
    }
    mockState.maxInFlight = 0;
    await drainQueue(org);
    const { data } = await owner.client.from('invoices').select('status').in('id', ids);
    expect(data!.every((r) => r.status === 'needs_review')).toBe(true);
    expect(mockState.maxInFlight).toBeLessThanOrEqual(QUEUE.maxConcurrent);
    expect(mockState.maxInFlight).toBeGreaterThan(1);
  });

  it('spending summary on real Supabase: approved, dated invoices only, exact amounts', async () => {
    const { data: rows } = await owner.client.rpc('spending_by_month', { p_org: org, p_from: '2026-11-01', p_to: '2026-11-30' });
    const total = rows!.find((r: { group_kind: string }) => r.group_kind === 'total');
    // Only the first invoice (T-1001) was approved, total 400.20 dated 2026-11-28
    expect(total).toMatchObject({ amount: '400.20', invoice_count: 1 });
    const { data: ex } = await owner.client.rpc('spending_exclusions', { p_org: org });
    expect(ex!.find((e: { reason: string }) => e.reason === 'needs_review')!.invoice_count).toBeGreaterThanOrEqual(8);
    const { data: leak } = await outsider.client.rpc('spending_by_month', { p_org: org, p_from: '2026-01-01', p_to: '2026-12-31' });
    expect(leak).toEqual([]);
  });

  it('rejects a file whose content is not what its name says', async () => {
    const { registerUploadedFiles } = await import('@/lib/invoices/process');
    const { data: inv } = await owner.client.from('invoices').insert({ org_id: org, location_id: loc, uploaded_by: owner.id, status: 'uploading' }).select('id').single();
    await owner.client.storage.from('invoices').upload(`${org}/${inv!.id}/0.pdf`, Buffer.from('MZ not really a pdf'), { contentType: 'application/pdf' });
    await expect(registerUploadedFiles(inv!.id, org)).rejects.toThrow(/valid photo or PDF/);
  });
});

'use server';

import { changedSince, CONFLICT } from '@/lib/concurrency';
import { jumpFor, lastPrices } from '@/lib/invoices/price-jumps';
import { kickQueue as startReading } from '@/lib/queue/kick';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import { adminClient } from '@/lib/supabase/admin';
import { requireWorkspace } from '@/lib/workspace';
import { parseAmount } from '@/core/decimal';
import { dbNum } from '@/lib/supabase/numeric';
import { drainQueue, recheckInvoice, registerUploadedFiles, resolveSupplier } from '@/lib/invoices/process';
import { CATEGORY_IDS } from '@/core/categories';
import { countPackFromName } from '@/core/invoice';
import { refreshInvoiceLinks } from '@/lib/ingredients/link';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const uuid = z.uuid();

/** Loads an invoice the signed-in user can access (row-level security decides). */
async function visibleInvoice(id: string) {
  if (!uuid.safeParse(id).success) return null;
  const supabase = await createClient();
  const { data } = await supabase.from('invoices').select('id, org_id, status, uploaded_by').eq('id', id).maybeSingle();
  return data;
}

export async function startInvoice(locationId: string, batchId?: string): Promise<Result<{ invoiceId: string; orgId: string }>> {
  const ws = await requireWorkspace();
  const user = await getUserClaims();
  if (!user || !uuid.safeParse(locationId).success) return { ok: false, error: 'Choose a location.' };
  if (batchId !== undefined && !uuid.safeParse(batchId).success) return { ok: false, error: 'Invalid upload batch.' };
  const supabase = await createClient();
  // Closed locations aren't billed, so they don't take new invoices (reopen under Locations).
  const { data: loc } = await supabase.from('locations').select('active').eq('id', locationId).eq('org_id', ws.org.id).maybeSingle();
  if (!loc) return { ok: false, error: 'Choose a location.' };
  if (!loc.active) return { ok: false, error: 'This location is closed. The owner can reopen it under Locations.' };
  const { data, error } = await supabase.from('invoices')
    .insert({ org_id: ws.org.id, location_id: locationId, uploaded_by: user.id, status: 'uploading', batch_id: batchId ?? null })
    .select('id').single();
  if (error || !data) {
    return { ok: false, error: error?.code === '42501' ? 'You don’t have permission to upload invoices.' : 'Could not start the upload. Please try again.' };
  }
  return { ok: true, invoiceId: data.id, orgId: ws.org.id };
}

/** Starts reading anything waiting in this organization's queue (called while someone is watching). */
export async function kickQueue(): Promise<void> {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') return;
  const supabase = await createClient();
  const { count } = await supabase.from('invoices').select('id', { count: 'exact', head: true })
    .eq('org_id', ws.org.id).in('status', ['queued', 'processing']);
  if (count) startReading(() => drainQueue(ws.org.id));
}

export async function submitInvoice(invoiceId: string, opts: { startReading?: boolean } = {}): Promise<Result> {
  const user = await getUserClaims();
  const inv = await visibleInvoice(invoiceId);
  if (!user || !inv || inv.uploaded_by !== user.id || inv.status !== 'uploading') {
    return { ok: false, error: 'This upload can’t be submitted.' };
  }
  try {
    await registerUploadedFiles(inv.id, inv.org_id);
  } catch (err) {
    await adminClient().from('invoices').update({ status: 'failed', error: (err as Error).message.slice(0, 500) }).eq('id', inv.id).eq('status', 'uploading');
    return { ok: false, error: (err as Error).message };
  }
  // Bulk uploads submit many invoices and start the queue once at the end.
  if (opts.startReading !== false) startReading(() => drainQueue(inv.org_id));
  revalidatePath('/invoices');
  return { ok: true };
}

/** Read a failed invoice again; or, for one wrongly rejected as “not an invoice”, read it again as a confirmed purchase document. */
export async function retryInvoice(invoiceId: string, opts: { confirmedInvoice?: boolean } = {}): Promise<Result> {
  const inv = await visibleInvoice(invoiceId);
  const from = opts.confirmedInvoice ? 'rejected' : 'failed';
  if (!inv || inv.status !== from) return { ok: false, error: opts.confirmedInvoice ? 'Only documents marked “not an invoice” can be sent back.' : 'Only failed invoices can be retried.' };
  const { count } = await adminClient().from('invoice_files').select('id', { count: 'exact', head: true }).eq('invoice_id', inv.id);
  if (!count) return { ok: false, error: 'The files for this invoice weren’t saved. Please upload it again.' };
  const { data } = await adminClient().from('invoices').update({ status: 'queued', error: null, attempts: 0, next_attempt_at: null, ...(opts.confirmedInvoice ? { user_confirmed: true } : {}) })
    .eq('id', inv.id).eq('status', from).select('id');
  if (!data?.length) return { ok: false, error: 'This invoice is already being processed.' };
  startReading(() => drainQueue(inv.org_id));
  revalidatePath(`/invoices/${inv.id}`);
  return { ok: true };
}

const amountField = z.string().trim().max(20).transform((s, ctx) => {
  if (s === '') return null;
  const d = parseAmount(s);
  if (!d) { ctx.addIssue({ code: 'custom', message: 'Enter a number, e.g. 12.50' }); return z.NEVER; }
  return d;
});
const textField = (max: number) => z.string().trim().max(max).transform((s) => (s === '' ? null : s));

const LineEdit = z.object({
  kind: z.enum(['product', 'fee', 'credit', 'tax', 'other']),
  description: z.string().trim().min(1, 'Enter a description.').max(300),
  quantity: amountField, quantity_unit: textField(30), unit_price: amountField, line_total: amountField,
  pack_count: amountField, pack_size: amountField, pack_unit: textField(12), catch_weight: z.boolean(),
  category: z.union([z.enum(CATEGORY_IDS), z.literal('')]),
}).superRefine((v, ctx) => {
  // Products and credits must have a category chosen on purpose (it decides whether they count as food cost).
  if ((v.kind === 'product' || v.kind === 'credit') && v.category === '') ctx.addIssue({ code: 'custom', message: 'Choose a category.', path: ['category'] });
}).transform((v) => ({ ...v, category: v.category === '' ? ('other' as const) : v.category }));
export type LineEditInput = z.input<typeof LineEdit>;

function lineRow(v: z.output<typeof LineEdit>) {
  return {
    kind: v.kind, description: v.description, quantity: dbNum(v.quantity, 4), quantity_unit: v.quantity_unit,
    unit_price: dbNum(v.unit_price, 4), line_total: dbNum(v.line_total, 2),
    pack_count: dbNum(v.pack_count, 4), pack_size: dbNum(v.pack_size, 4), pack_unit: v.pack_unit,
    catch_weight: v.catch_weight, category: v.category,
  };
}
function parseLine(input: LineEditInput) {
  const parsed = LineEdit.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the values.' } as const;
  for (const k of ['pack_count', 'pack_size'] as const) {
    const d = parsed.data[k];
    if (d && !d.greaterThan(0)) return { error: 'Pack numbers must be greater than zero.' } as const;
  }
  return { value: parsed.data } as const;
}

export async function updateLine(lineId: string, invoiceId: string, input: LineEditInput, loadedAt?: string | null): Promise<Result> {
  if (!uuid.safeParse(lineId).success) return { ok: false, error: 'Line not found.' };
  const p = parseLine(input);
  if ('error' in p) return { ok: false, error: p.error! };
  const supabase = await createClient();
  if (await changedSince(supabase as never, 'invoice_lines', lineId, loadedAt)) return { ok: false, error: CONFLICT };
  // pack_text is the AI's printed pack; after a person edits the line, the Pack column shows the corrected fields.
  // The save itself also requires the line to be unchanged since it was loaded (no gap between check and write).
  const loaded = loadedAt && !Number.isNaN(Date.parse(loadedAt)) ? loadedAt : null;
  let q = supabase.from('invoice_lines').update({ ...lineRow(p.value), pack_text: null }).eq('id', lineId).eq('invoice_id', invoiceId);
  if (loaded) q = q.lte('updated_at', loaded);
  const { data, error } = await q.select('id');
  if (!error && !data?.length && loaded && await changedSince(supabase as never, 'invoice_lines', lineId, loaded)) return { ok: false, error: CONFLICT };
  if (error || !data?.length) return { ok: false, error: 'This line can’t be edited (the invoice may already be approved).' };
  await recheckInvoice(invoiceId);
  revalidatePath(`/invoices/${invoiceId}`);
  return { ok: true };
}

/** Adds a line the AI missed (or for invoices typed in by hand). */
export async function addLine(invoiceId: string, input: LineEditInput): Promise<Result> {
  const inv = await visibleInvoice(invoiceId);
  if (!inv || inv.status !== 'needs_review') return { ok: false, error: 'Lines can only be added while an invoice is under review.' };
  const p = parseLine(input);
  if ('error' in p) return { ok: false, error: p.error! };
  const supabase = await createClient();
  const { data: last } = await supabase.from('invoice_lines').select('position').eq('invoice_id', invoiceId)
    .order('position', { ascending: false }).limit(1).maybeSingle();
  // Pack left blank but the name says e.g. "12CT": use it (shown in the Pack column, editable).
  const v = p.value;
  const namePack = v.kind === 'product' && !v.pack_size && !v.pack_unit && !v.catch_weight ? countPackFromName(v.description) : null;
  const row = namePack
    ? { ...lineRow({ ...v, pack_size: namePack.packSize, pack_unit: namePack.packUnit }), pack_text: namePack.packText }
    : lineRow(v);
  const { error } = await supabase.from('invoice_lines').insert({
    org_id: inv.org_id, invoice_id: invoiceId, position: (last?.position ?? -1) + 1, ...row,
  });
  if (error) return { ok: false, error: 'Could not add the line.' };
  await recheckInvoice(invoiceId);
  revalidatePath(`/invoices/${invoiceId}`);
  return { ok: true };
}

export async function deleteLine(lineId: string, invoiceId: string): Promise<Result> {
  if (!uuid.safeParse(lineId).success) return { ok: false, error: 'Line not found.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('invoice_lines').delete().eq('id', lineId).eq('invoice_id', invoiceId).select('id');
  if (error || !data?.length) return { ok: false, error: 'This line can’t be removed (the invoice may already be approved).' };
  await recheckInvoice(invoiceId);
  revalidatePath(`/invoices/${invoiceId}`);
  return { ok: true };
}

/** Owners/managers: reopen an approved invoice to correct it. The change is in the audit log. */
export async function reopenInvoice(invoiceId: string): Promise<Result> {
  if (!uuid.safeParse(invoiceId).success) return { ok: false, error: 'Invoice not found.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('reopen_invoice', { p_invoice: invoiceId });
  if (error) return { ok: false, error: error.message.includes('Only approved') ? 'Only approved invoices can be reopened.' : 'Only owners and managers can reopen invoices.' };
  await recheckInvoice(invoiceId);
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath('/invoices');
  return { ok: true };
}

const HeaderEdit = z.object({
  supplier_name: textField(160), invoice_number: textField(80),
  invoice_date: z.string().trim()
    .refine((s) => s === '' || (/^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s), 'Use a valid date.')
    .refine((s) => s === '' || (s >= '2000-01-01' && s <= '2100-12-31'), 'Use a valid date.')
    .transform((s) => (s === '' ? null : s)),
  subtotal: amountField, tax: amountField, total: amountField,
});
export type HeaderEditInput = z.input<typeof HeaderEdit>;

export async function updateHeader(invoiceId: string, input: HeaderEditInput): Promise<Result> {
  const parsed = HeaderEdit.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the values.' };
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.from('invoices').update({
    supplier_name: v.supplier_name, invoice_number: v.invoice_number, invoice_date: v.invoice_date,
    subtotal: dbNum(v.subtotal, 2), tax: dbNum(v.tax, 2), total: dbNum(v.total, 2),
  }).eq('id', invoiceId).select('id');
  if (error || !data?.length) return { ok: false, error: 'This invoice can’t be edited (it may already be approved).' };
  // A corrected supplier name points the invoice at the right supplier (spending report, remembered matches, duplicates).
  const inv = await visibleInvoice(invoiceId);
  if (inv) await adminClient().from('invoices').update({ supplier_id: await resolveSupplier(inv.org_id, v.supplier_name) }).eq('id', invoiceId).eq('status', 'needs_review');
  await recheckInvoice(invoiceId);
  revalidatePath(`/invoices/${invoiceId}`);
  return { ok: true };
}

export async function approveInvoice(invoiceId: string, acknowledgedWarnings: boolean): Promise<Result> {
  const inv = await visibleInvoice(invoiceId);
  if (!inv) return { ok: false, error: 'Invoice not found.' };
  const supabase = await createClient();
  const [{ data: head }, { data: lineFlags }] = await Promise.all([
    supabase.from('invoices').select('flags').eq('id', invoiceId).single(),
    supabase.from('invoice_lines').select('flags, ingredient_id, cost_per_base::text').eq('invoice_id', invoiceId),
  ]);
  // Price jumps count as warnings too (a $45.00 typo for $4.50 must not be approved unseen).
  const last = await lastPrices(supabase as never, invoiceId, lineFlags ?? []);
  const hasJump = (lineFlags ?? []).some((l) => jumpFor(l, last));
  const hasWarnings = (head?.flags?.length ?? 0) > 0 || (lineFlags ?? []).some((l) => l.flags.length > 0) || hasJump;
  if (hasWarnings && !acknowledgedWarnings) return { ok: false, error: 'Please confirm you’ve checked the flagged items.' };
  const { error } = await supabase.rpc('approve_invoice', { p_invoice: invoiceId });
  if (error) return { ok: false, error: error.message.includes('waiting for review') ? 'Only invoices waiting for review can be approved.' : 'Could not approve this invoice.' };
  await refreshInvoiceLinks(invoiceId);
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath('/invoices');
  return { ok: true };
}

export async function deleteInvoice(invoiceId: string): Promise<Result> {
  const ws = await requireWorkspace();
  if (!['owner', 'manager'].includes(ws.org.role)) return { ok: false, error: 'Only owners and managers can delete invoices.' };
  const inv = await visibleInvoice(invoiceId);
  if (!inv) return { ok: false, error: 'Invoice not found.' };
  const { data: files } = await adminClient().storage.from('invoices').list(`${inv.org_id}/${inv.id}`, { limit: 100 });
  const supabase = await createClient();
  const { data, error } = await supabase.from('invoices').delete().eq('id', inv.id).select('id');
  if (error || !data?.length) return { ok: false, error: 'Could not delete this invoice.' };
  if (files?.length) await adminClient().storage.from('invoices').remove(files.map((f) => `${inv.org_id}/${inv.id}/${f.name}`));
  revalidatePath('/invoices');
  redirect('/invoices?notice=deleted');
}

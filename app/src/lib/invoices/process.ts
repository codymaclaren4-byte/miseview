import 'server-only';
import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { adminClient } from '@/lib/supabase/admin';
import { parseAmount } from '@/core/decimal';
import { dbNum } from '@/lib/supabase/numeric';
import { checkInvoice, checkLine, type InvoiceFlag, type LineInput } from '@/core/invoice';
import { extractInvoice, ExtractionError, NotConfiguredError, type ExtractedInvoice } from './extract';
import { MAX_FILE_BYTES, MAX_FILES, MAX_PAGES, TYPE_BY_EXT, signatureMatches } from './files';
import { prepareForReading } from './prepare';
import { CATEGORY_IDS } from '@/core/categories';

const BUCKET = 'invoices';
const supplierKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 160);
const isoDate = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : null);
const clip = (s: string | null | undefined, n: number) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, n) : null);

async function countPdfPages(data: Buffer): Promise<number> {
  try {
    const doc = await PDFDocument.load(data, { ignoreEncryption: true, updateMetadata: false });
    return doc.getPageCount();
  } catch {
    throw new Error('That PDF could not be opened. It may be damaged or password-protected.');
  }
}

/**
 * Step 1 (called right after the browser finishes uploading): verify the uploaded files,
 * record them, detect duplicate files, and queue the invoice. The caller has already
 * checked that the signed-in user owns this invoice.
 */
export async function registerUploadedFiles(invoiceId: string, orgId: string) {
  const db = adminClient();
  const folder = `${orgId}/${invoiceId}`;
  const { data: objects, error } = await db.storage.from(BUCKET).list(folder, { limit: 100, sortBy: { column: 'name', order: 'asc' } });
  if (error) throw new Error('Could not read the uploaded files.');
  const files = (objects ?? []).filter((o) => o.name && !o.name.startsWith('.'));
  if (files.length === 0) throw new Error('No files were uploaded.');
  if (files.length > MAX_FILES) throw new Error(`Upload at most ${MAX_FILES} files per invoice.`);

  const rows = [];
  let pages = 0;
  for (const obj of files.sort((a, b) => parseInt(a.name) - parseInt(b.name))) {
    const m = /^(\d{1,2})\.(jpg|jpeg|png|webp|pdf)$/.exec(obj.name);
    if (!m) throw new Error('Unexpected file in upload.');
    const type = TYPE_BY_EXT[m[2]];
    const { data: blob, error: dlErr } = await db.storage.from(BUCKET).download(`${folder}/${obj.name}`);
    if (dlErr || !blob) throw new Error('Could not read the uploaded files.');
    const buf = Buffer.from(await blob.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_FILE_BYTES) throw new Error('Each file must be under 10 MB.');
    if (!signatureMatches(type, buf.subarray(0, 12))) throw new Error('One of the files isn’t a valid photo or PDF.');
    const filePages = type === 'application/pdf' ? await countPdfPages(buf) : 1;
    pages += filePages;
    rows.push({
      org_id: orgId, invoice_id: invoiceId, storage_path: `${folder}/${obj.name}`, content_type: type,
      bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), position: Number(m[1]), pages: filePages,
    });
  }
  if (pages > MAX_PAGES) throw new Error(`An invoice can have at most ${MAX_PAGES} pages.`);

  // Same file already uploaded for another invoice in this organization?
  const { data: dupes } = await db.from('invoice_files').select('invoice_id')
    .eq('org_id', orgId).in('sha256', rows.map((r) => r.sha256)).neq('invoice_id', invoiceId).limit(1);

  const { error: insErr } = await db.from('invoice_files').insert(rows);
  if (insErr) throw new Error('Could not save the uploaded files.');
  const { data: queued } = await db.from('invoices').update({
    status: 'queued',
    page_count: pages,
    duplicate_of: dupes?.[0]?.invoice_id ?? null,
    flags: dupes?.length ? ['possible_duplicate'] : [],
  }).eq('id', invoiceId).eq('status', 'uploading').select('id');
  if (!queued?.length) throw new Error('This invoice was already submitted.');
}

// ---------------------------------------------------------------------------
// Reading queue. Invoices wait in 'queued'; at most MAX_CONCURRENT are read at a time
// per server instance. When the AI service is busy, the invoice goes back to the queue
// with a growing delay instead of failing. The queue is "kicked" after uploads and
// while someone is watching the invoices pages, so no separate scheduler is needed.
// ---------------------------------------------------------------------------
export const QUEUE = { maxConcurrent: 3, maxAttempts: 6, staleProcessingMinutes: 10, baseDelaySeconds: 20 };

let running = 0;
const waiters: (() => void)[] = [];
async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= QUEUE.maxConcurrent) await new Promise<void>((r) => waiters.push(r));
  running++;
  try { return await fn(); } finally { running--; waiters.shift()?.(); }
}

/** Delay before retry number `attempt` (1-based): 20s, 40s, 80s ... capped at 10 minutes. */
export const retryDelaySeconds = (attempt: number) => Math.min(600, QUEUE.baseDelaySeconds * 2 ** Math.max(0, attempt - 1));

/**
 * Reads every invoice of the organization that is due, a few at a time.
 * Also puts back invoices stuck in 'processing' (e.g. the server restarted mid-read).
 */
export async function drainQueue(orgId: string, limit = 50) {
  const db = adminClient();
  const staleBefore = new Date(Date.now() - QUEUE.staleProcessingMinutes * 60_000).toISOString();
  await db.from('invoices').update({ status: 'queued', processing_started_at: null })
    .eq('org_id', orgId).eq('status', 'processing').lt('processing_started_at', staleBefore);
  const now = new Date().toISOString();
  const { data: due } = await db.from('invoices').select('id')
    .eq('org_id', orgId).eq('status', 'queued')
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${now}`)
    .order('created_at').limit(limit);
  await Promise.all((due ?? []).map((d) => withSlot(() => processInvoice(d.id))));
}

/**
 * Step 2 (background): read the invoice with AI, check the numbers, store results for review.
 * Safe to call twice: only a due invoice in 'queued' is claimed.
 */
export async function processInvoice(invoiceId: string) {
  const db = adminClient();
  const { data: current } = await db.from('invoices').select('attempts, next_attempt_at').eq('id', invoiceId).maybeSingle();
  if (!current || (current.next_attempt_at && new Date(current.next_attempt_at) > new Date())) return;
  const attempt = current.attempts + 1;
  const { data: claimed } = await db.from('invoices')
    .update({ status: 'processing', error: null, attempts: attempt, processing_started_at: new Date().toISOString(), next_attempt_at: null })
    .eq('id', invoiceId).eq('status', 'queued').eq('attempts', current.attempts)
    .select('id, org_id, page_count, flags, duplicate_of').maybeSingle();
  if (!claimed) return;
  const orgId = claimed.org_id;

  const fail = async (message: string) => {
    await db.from('invoices').update({ status: 'failed', error: message.slice(0, 500), processing_started_at: null }).eq('id', invoiceId);
  };
  const requeueOrFail = async (message: string) => {
    if (attempt >= QUEUE.maxAttempts) return fail(message);
    const next = new Date(Date.now() + retryDelaySeconds(attempt) * 1000).toISOString();
    await db.from('invoices').update({ status: 'queued', next_attempt_at: next, processing_started_at: null }).eq('id', invoiceId);
  };

  try {
    const { data: allowance, error: aErr } = await db.rpc('ai_allowance', { p_org: orgId, p_feature: 'invoice' }).single();
    if (aErr || !allowance) return fail('We couldn’t check your scanning allowance. Please try again.');
    if (allowance.used + (claimed.page_count ?? 1) > allowance.allowed) {
      return fail(`You’ve reached this month’s limit of ${allowance.allowed} invoice pages. Contact support if you need more.`);
    }

    const { data: fileRows } = await db.from('invoice_files').select('storage_path, content_type').eq('invoice_id', invoiceId).order('position');
    const files = [];
    for (const f of fileRows ?? []) {
      const { data: blob } = await db.storage.from(BUCKET).download(f.storage_path);
      if (!blob) return fail('We couldn’t read the uploaded files. Please upload them again.');
      files.push(await prepareForReading({ contentType: f.content_type, data: Buffer.from(await blob.arrayBuffer()) }));
    }

    let result;
    try {
      result = await extractInvoice(files);
    } catch (err) {
      if (err instanceof NotConfiguredError) {
        console.error('invoice extraction not configured', invoiceId, err.message);
        return fail('Invoice reading isn’t switched on yet. Your file is saved. Press “Try reading again” once it is; nothing is wrong with your invoice.');
      }
      const usage = err instanceof ExtractionError ? err.usage : undefined;
      if (usage) await recordUsage(orgId, invoiceId, claimed.page_count ?? 1, usage, null);
      console.error('invoice extraction failed', invoiceId, (err as Error)?.message);
      const status = (err as { status?: number })?.status;
      const transient = status === 429 || status === 529 || (typeof status === 'number' && status >= 500)
        || /timeout|ECONNRESET|fetch failed|network/i.test((err as Error)?.message ?? '');
      if (transient) return requeueOrFail('The reading service was busy for too long. Press “Try reading again” in a few minutes.');
      return fail(err instanceof ExtractionError
        ? `${err.message} Please check the file and try again.`
        : 'Try again, or upload a clearer, well-lit photo or the original PDF. If it keeps happening, contact support.');
    }
    await recordUsage(orgId, invoiceId, claimed.page_count ?? 1, result.usage, result.model);
    await saveExtraction(invoiceId, orgId, result.invoice, result.model, claimed.flags as InvoiceFlag[]);
  } catch (err) {
    console.error('invoice processing error', invoiceId, (err as Error)?.message);
    await fail('Something went wrong while reading this invoice. Please try again.');
  }
}

async function recordUsage(orgId: string, invoiceId: string, pages: number, u: { inputTokens: number; outputTokens: number; costUsd: number }, model: string | null) {
  await adminClient().from('ai_usage').insert({
    org_id: orgId, feature: 'invoice', pages, invoice_id: invoiceId,
    input_tokens: u.inputTokens, output_tokens: u.outputTokens, cost_usd: Number(u.costUsd.toFixed(6)), model,
  });
}

export function toLineInput(l: {
  kind: string; quantity: unknown; unit_price: unknown; line_total: unknown; pack_count: unknown; pack_size: unknown;
  pack_unit: string | null; quantity_unit: string | null; catch_weight: boolean; confidence: string;
}): LineInput {
  const pos = (v: unknown) => { const d = parseAmount(v); return d && d.greaterThan(0) ? d : null; };
  return {
    kind: (['product', 'fee', 'credit', 'tax', 'other'].includes(l.kind) ? l.kind : 'other') as LineInput['kind'],
    quantity: parseAmount(l.quantity),
    unitPrice: parseAmount(l.unit_price),
    lineTotal: parseAmount(l.line_total),
    packCount: pos(l.pack_count),
    packSize: pos(l.pack_size),
    packUnit: l.pack_unit,
    quantityUnit: l.quantity_unit,
    catchWeight: l.catch_weight,
    confidence: (['high', 'medium', 'low'].includes(l.confidence) ? l.confidence : 'medium') as LineInput['confidence'],
  };
}

async function saveExtraction(invoiceId: string, orgId: string, x: ExtractedInvoice, model: string, priorFlags: InvoiceFlag[]) {
  const db = adminClient();
  const lines = x.lines.slice(0, 500).map((l, i) => {
    const input = toLineInput(l);
    return {
      row: {
        org_id: orgId, invoice_id: invoiceId, position: i, kind: input.kind,
        description: clip(l.description, 300) ?? '(no description)',
        item_code: clip(l.item_code, 60),
        quantity: dbNum(input.quantity, 4), quantity_unit: clip(l.quantity_unit, 30),
        unit_price: dbNum(input.unitPrice, 4), line_total: dbNum(input.lineTotal, 2),
        pack_text: clip(l.pack_text, 60), pack_count: dbNum(input.packCount, 4), pack_size: dbNum(input.packSize, 4),
        pack_unit: clip(l.pack_unit, 12), catch_weight: input.catchWeight, confidence: input.confidence,
        category: (CATEGORY_IDS as readonly string[]).includes(l.category) ? l.category : 'other',
        flags: checkLine(input), edited: false,
      },
      input,
    };
  });

  const header = {
    subtotal: parseAmount(x.subtotal), tax: parseAmount(x.tax), total: parseAmount(x.total),
    invoiceDate: isoDate(x.invoice_date),
  };
  const today = new Date().toISOString().slice(0, 10);
  const flags = new Set<InvoiceFlag>([...priorFlags.filter((f) => f === 'possible_duplicate'), ...checkInvoice(header, lines.map((l) => l.input), today)]);
  if (!x.is_invoice) flags.add('not_an_invoice');

  // Supplier (created on first sight; reviewers can correct the name).
  let supplierId: string | null = null;
  const supplierName = clip(x.supplier_name, 160);
  if (supplierName && supplierKey(supplierName)) {
    const { data: sup } = await db.from('suppliers')
      .upsert({ org_id: orgId, name: supplierName, name_key: supplierKey(supplierName) }, { onConflict: 'org_id,name_key', ignoreDuplicates: false })
      .select('id').single();
    supplierId = sup?.id ?? null;
  }
  const invoiceNumber = clip(x.invoice_number, 80);
  let duplicateOf: string | null = null;
  if (supplierId && invoiceNumber) {
    const { data: same } = await db.from('invoices').select('id')
      .eq('org_id', orgId).eq('supplier_id', supplierId).eq('invoice_number', invoiceNumber)
      .neq('id', invoiceId).not('status', 'in', '(failed,rejected)').limit(1);
    if (same?.length) { flags.add('possible_duplicate'); duplicateOf = same[0].id; }
  }

  await db.from('invoice_lines').delete().eq('invoice_id', invoiceId);
  if (lines.length) {
    const { error } = await db.from('invoice_lines').insert(lines.map((l) => l.row));
    if (error) throw new Error(`saving lines failed: ${error.code}`);
  }
  const currency = x.currency && /^[A-Z]{3}$/.test(x.currency.trim().toUpperCase()) ? x.currency.trim().toUpperCase() : null;
  const { error: upErr } = await db.from('invoices').update({
    status: x.is_invoice ? 'needs_review' : 'rejected',
    supplier_id: supplierId, supplier_name: supplierName, invoice_number: invoiceNumber,
    invoice_date: header.invoiceDate, due_date: isoDate(x.due_date), currency,
    subtotal: dbNum(header.subtotal, 2), tax: dbNum(header.tax, 2), total: dbNum(header.total, 2),
    flags: [...flags], ...(duplicateOf ? { duplicate_of: duplicateOf } : {}),
    extraction: x as unknown as never, model,
    error: x.is_invoice ? null : clip(x.not_invoice_reason, 500),
  }).eq('id', invoiceId);
  if (upErr) throw new Error(`saving invoice failed: ${upErr.code}`);
}

/** Recompute line and invoice flags after a person edits values (keeps duplicate/not-invoice flags). */
export async function recheckInvoice(invoiceId: string) {
  const db = adminClient();
  const { data: inv } = await db.from('invoices').select('subtotal, tax, total, invoice_date, flags, status').eq('id', invoiceId).single();
  if (!inv || inv.status !== 'needs_review') return;
  const { data: lines } = await db.from('invoice_lines').select('*').eq('invoice_id', invoiceId).order('position');
  const inputs = (lines ?? []).map((l) => toLineInput(l));
  for (const [i, l] of (lines ?? []).entries()) {
    const f = checkLine(inputs[i]);
    if (f.join() !== (l.flags ?? []).join()) await db.from('invoice_lines').update({ flags: f, edited: l.edited }).eq('id', l.id);
  }
  const keep = (inv.flags as InvoiceFlag[]).filter((f) => f === 'possible_duplicate' || f === 'not_an_invoice');
  const header = { subtotal: parseAmount(inv.subtotal), tax: parseAmount(inv.tax), total: parseAmount(inv.total), invoiceDate: inv.invoice_date };
  const flags = [...new Set([...keep, ...checkInvoice(header, inputs, new Date().toISOString().slice(0, 10))])];
  await db.from('invoices').update({ flags }).eq('id', invoiceId);
}

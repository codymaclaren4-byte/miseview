import 'server-only';
import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { adminClient } from '@/lib/supabase/admin';
import { parseAmount } from '@/core/decimal';
import { dbNum } from '@/lib/supabase/numeric';
import { checkInvoice, checkLine, countPackFromName, type InvoiceFlag } from '@/core/invoice';
import { toLineInput } from './process-helpers';
import { refreshInvoiceLinks } from '@/lib/ingredients/link';
import { AI_CONFIG, extractInvoice, ExtractionError, NotConfiguredError, type ExtractedInvoice } from './extract';
import { reserveAi, settleAi } from '@/lib/ai/allowance';
import { MAX_FILE_BYTES, MAX_FILES, MAX_PAGES, TYPE_BY_EXT, signatureMatches } from './files';
import { prepareForReading } from './prepare';
import { CATEGORY_IDS } from '@/core/categories';
import { reportError } from '@/lib/errors/report';

const BUCKET = 'invoices';
/** Supplier name key: case, punctuation and legal endings ignored ("SYSCO BOSTON, LLC" = "Sysco Boston"). */
export const supplierKey = (name: string) => name.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(llc|l l c|inc|incorporated|co|corp|corporation|company|ltd|limited|lp|llp|the)\b/g, ' ')
  .replace(/\s+/g, ' ').trim().slice(0, 160);

/** Finds the organization's supplier by name key, or creates it (the first spelling seen is kept). */
export async function resolveSupplier(orgId: string, name: string | null): Promise<string | null> {
  const key = name ? supplierKey(name) : '';
  if (!name || !key) return null;
  const db = adminClient();
  const { data: found } = await db.from('suppliers').select('id').eq('org_id', orgId).eq('name_key', key).maybeSingle();
  if (found) return found.id;
  await db.from('suppliers').upsert({ org_id: orgId, name, name_key: key }, { onConflict: 'org_id,name_key', ignoreDuplicates: true });
  const { data: again } = await db.from('suppliers').select('id').eq('org_id', orgId).eq('name_key', key).maybeSingle();
  return again?.id ?? null;
}

/** Another invoice from the same supplier with the same number (not failed/rejected). */
async function findDuplicateNumber(orgId: string, invoiceId: string, supplierId: string | null, invoiceNumber: string | null) {
  if (!supplierId || !invoiceNumber) return null;
  const { data: same } = await adminClient().from('invoices').select('id')
    .eq('org_id', orgId).eq('supplier_id', supplierId).eq('invoice_number', invoiceNumber)
    .neq('id', invoiceId).not('status', 'in', '(failed,rejected,uploading)').limit(1);
  return same?.[0]?.id ?? null;
}
const isoDate = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : null);
const clip = (s: string | null | undefined, n: number) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, n) : null);

export async function countPdfPages(data: Buffer): Promise<number> {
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
  if (rows.reduce((n, r) => n + r.bytes, 0) > MAX_TOTAL_BYTES) throw new Error('These files are too large together (over 24 MB). Upload fewer pages at a time, or smaller photos.');

  // Same file already uploaded for another invoice in this organization?
  const { data: dupes } = await db.from('invoice_files').select('invoice_id, invoices!inner(status)')
    .eq('org_id', orgId).in('sha256', rows.map((r) => r.sha256)).neq('invoice_id', invoiceId)
    .in('invoices.status', ['queued', 'processing', 'needs_review', 'approved']).limit(1);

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
export const QUEUE = { maxConcurrent: 3, maxAttempts: 6, staleProcessingMinutes: 20, baseDelaySeconds: 20 };
export const MAX_TOTAL_BYTES = 24 * 1024 * 1024;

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
export async function drainQueue(orgId: string, limit = 50, claimUntil?: number): Promise<number> {
  const db = adminClient();
  const staleBefore = new Date(Date.now() - QUEUE.staleProcessingMinutes * 60_000).toISOString();
  // Stuck reads: give up after the maximum attempts, otherwise put back in the queue.
  await db.from('invoices').update({ status: 'failed', processing_started_at: null, error: 'Reading kept getting interrupted. Press “Try reading again”.' })
    .eq('org_id', orgId).eq('status', 'processing').lt('processing_started_at', staleBefore).gte('attempts', QUEUE.maxAttempts);
  await db.from('invoices').update({ status: 'queued', processing_started_at: null })
    .eq('org_id', orgId).eq('status', 'processing').lt('processing_started_at', staleBefore).lt('attempts', QUEUE.maxAttempts);
  const now = new Date().toISOString();
  const { data: due } = await db.from('invoices').select('id')
    .eq('org_id', orgId).eq('status', 'queued')
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${now}`)
    .order('created_at').limit(limit);
  // claimUntil: a time-limited worker stops starting new reads (an item not started stays queued for the next run).
  let started = 0;
  await Promise.all((due ?? []).map((d) => withSlot(async () => {
    if (claimUntil && Date.now() > claimUntil) return;
    started++;
    await processInvoice(d.id);
  })));
  return started;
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
  if (attempt > 20) return; // database limit; the stale path marks it failed
  const claimedAt = new Date().toISOString();
  const { data: claimed } = await db.from('invoices')
    .update({ status: 'processing', error: null, attempts: attempt, processing_started_at: claimedAt, next_attempt_at: null })
    .eq('id', invoiceId).eq('status', 'queued').eq('attempts', current.attempts)
    .select('id, org_id, page_count, flags, duplicate_of, user_confirmed').maybeSingle();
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
    const reservation = await reserveAi(orgId, 'invoice', claimed.page_count ?? 1, invoiceId);
    if ('error' in reservation) return fail(reservation.error);

    const { data: fileRows } = await db.from('invoice_files').select('storage_path, content_type').eq('invoice_id', invoiceId).order('position');
    const files = [];
    for (const f of fileRows ?? []) {
      const { data: blob } = await db.storage.from(BUCKET).download(f.storage_path);
      if (!blob) return fail('We couldn’t read the uploaded files. Please upload them again.');
      files.push(await prepareForReading({ contentType: f.content_type, data: Buffer.from(await blob.arrayBuffer()) }));
    }

    let result;
    try {
      result = await extractInvoice(files, { userConfirmed: claimed.user_confirmed });
    } catch (err) {
      if (err instanceof NotConfiguredError) {
        await db.from('ai_usage').delete().eq('id', reservation.id);
        console.error('invoice extraction not configured', invoiceId, err.message);
        return fail('Invoice reading isn’t switched on yet. Your file is saved. Press “Try reading again” once it is; nothing is wrong with your invoice.');
      }
      const usage = err instanceof ExtractionError ? err.usage : undefined;
      const status = (err as { status?: number })?.status;
      if (usage) await settleAi(reservation.id, { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens }, AI_CONFIG.model, AI_CONFIG.inputUsdPerMTok, AI_CONFIG.outputUsdPerMTok);
      // Refused before any work (rate limit / overloaded): those pages weren't used.
      else if (status === 429 || status === 529) await db.from('ai_usage').delete().eq('id', reservation.id);
      console.error('invoice extraction failed', invoiceId, (err as Error)?.message);
      const transient = status === 429 || status === 529 || (typeof status === 'number' && status >= 500)
        || /timeout|ECONNRESET|fetch failed|network/i.test((err as Error)?.message ?? '');
      if (status === 413) return fail('This upload is too large for the reader. Upload fewer pages at a time, or smaller photos.');
      if (transient) return requeueOrFail('The reading service was busy for too long. Press “Try reading again” in a few minutes.');
      return fail(err instanceof ExtractionError
        ? `${err.message} Please check the file and try again.`
        : 'Try again, or upload a clearer, well-lit photo or the original PDF. If it keeps happening, contact support.');
    }
    await settleAi(reservation.id, { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens }, result.model, AI_CONFIG.inputUsdPerMTok, AI_CONFIG.outputUsdPerMTok);
    // Only save if this read still owns the invoice (a stuck read may have been restarted meanwhile).
    const { data: still } = await db.from('invoices').select('status, processing_started_at').eq('id', invoiceId).maybeSingle();
    if (!still || still.status !== 'processing' || !still.processing_started_at || Date.parse(still.processing_started_at) !== Date.parse(claimedAt)) {
      console.error('invoice read finished after losing its claim; result discarded', invoiceId);
      return;
    }
    await saveExtraction(invoiceId, orgId, result.invoice, result.model, claimed.flags as InvoiceFlag[], claimed.user_confirmed);
  } catch (err) {
    console.error('invoice processing error', invoiceId, (err as Error)?.message);
    await reportError('invoice-read', null, err);
    await fail('Something went wrong while reading this invoice. Please try again.');
  }
}


export { toLineInput };

async function saveExtraction(invoiceId: string, orgId: string, x: ExtractedInvoice, model: string, priorFlags: InvoiceFlag[], userConfirmed = false) {
  const db = adminClient();
  const isInvoice = x.is_invoice || userConfirmed;
  const lines = x.lines.slice(0, 500).map((l, i) => {
    let input = toLineInput(l);
    let packText = l.pack_text;
    // The AI left the pack blank but the name says e.g. "12CT": read it deterministically.
    const namePack = input.kind === 'product' && !input.packSize && !l.pack_unit && !input.catchWeight ? countPackFromName(l.description) : null;
    if (namePack) {
      input = { ...input, packSize: namePack.packSize, packUnit: namePack.packUnit };
      packText = packText ?? namePack.packText;
    }
    return {
      row: {
        org_id: orgId, invoice_id: invoiceId, position: i, kind: input.kind,
        description: clip(l.description, 300) ?? '(no description)',
        item_code: clip(l.item_code, 60),
        quantity: dbNum(input.quantity, 4), quantity_unit: clip(l.quantity_unit, 30),
        unit_price: dbNum(input.unitPrice, 4), line_total: dbNum(input.lineTotal, 2),
        pack_text: clip(packText, 60), pack_count: dbNum(input.packCount, 4), pack_size: dbNum(input.packSize, 4),
        pack_unit: clip(input.packUnit, 12), catch_weight: input.catchWeight, confidence: input.confidence,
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
  if (!isInvoice) flags.add('not_an_invoice');
  if (x.lines.length > 500) flags.add('too_many_lines');

  // Supplier (created on first sight; reviewers can correct the name).
  const supplierName = clip(x.supplier_name, 160);
  const supplierId = await resolveSupplier(orgId, supplierName);
  const invoiceNumber = clip(x.invoice_number, 80);
  const duplicateOf = await findDuplicateNumber(orgId, invoiceId, supplierId, invoiceNumber);
  if (duplicateOf) flags.add('possible_duplicate');

  await db.from('invoice_lines').delete().eq('invoice_id', invoiceId);
  if (lines.length) {
    const { error } = await db.from('invoice_lines').insert(lines.map((l) => l.row));
    if (error) throw new Error(`saving lines failed: ${error.code}`);
  }
  const currency = x.currency && /^[A-Z]{3}$/.test(x.currency.trim().toUpperCase()) ? x.currency.trim().toUpperCase() : null;
  const { error: upErr } = await db.from('invoices').update({
    status: isInvoice ? 'needs_review' : 'rejected',
    supplier_id: supplierId, supplier_name: supplierName, invoice_number: invoiceNumber,
    invoice_date: header.invoiceDate, due_date: isoDate(x.due_date), currency,
    subtotal: dbNum(header.subtotal, 2), tax: dbNum(header.tax, 2), total: dbNum(header.total, 2),
    flags: [...flags], ...(duplicateOf ? { duplicate_of: duplicateOf } : {}),
    extraction: x as unknown as never, model,
    error: isInvoice ? null : clip(x.not_invoice_reason, 500),
  }).eq('id', invoiceId);
  if (upErr) throw new Error(`saving invoice failed: ${upErr.code}`);
  // Items bought before link to their ingredients automatically (remembered matches).
  await refreshInvoiceLinks(invoiceId);
}

/** Recompute line and invoice flags after a person edits values (keeps duplicate/not-invoice flags). */
export async function recheckInvoice(invoiceId: string) {
  const db = adminClient();
  const { data: inv } = await db.from('invoices').select('org_id, supplier_id, invoice_number, duplicate_of, subtotal, tax, total, invoice_date, flags, status').eq('id', invoiceId).single();
  if (!inv || inv.status !== 'needs_review') return;
  // Duplicate: same supplier + number now, or the same file as an invoice that still exists.
  const byNumber = await findDuplicateNumber(inv.org_id, invoiceId, inv.supplier_id, inv.invoice_number);
  let dupOf: string | null = byNumber;
  if (!dupOf && inv.duplicate_of) {
    const { data: other } = await db.from('invoices').select('id, status').eq('id', inv.duplicate_of).maybeSingle();
    if (other && !['failed', 'rejected', 'uploading'].includes(other.status)) dupOf = other.id;
  }
  const { data: lines } = await db.from('invoice_lines').select('*').eq('invoice_id', invoiceId).order('position');
  const inputs = (lines ?? []).map((l) => toLineInput(l));
  for (const [i, l] of (lines ?? []).entries()) {
    const f = checkLine(inputs[i]);
    if (f.join() !== (l.flags ?? []).join()) await db.from('invoice_lines').update({ flags: f, edited: l.edited }).eq('id', l.id);
  }
  const keep: InvoiceFlag[] = (inv.flags as InvoiceFlag[]).filter((f) => f === 'not_an_invoice' || f === 'too_many_lines');
  if (dupOf) keep.push('possible_duplicate');
  const header = { subtotal: parseAmount(inv.subtotal), tax: parseAmount(inv.tax), total: parseAmount(inv.total), invoiceDate: inv.invoice_date };
  const flags = [...new Set([...keep, ...checkInvoice(header, inputs, new Date().toISOString().slice(0, 10))])];
  await db.from('invoices').update({ flags, duplicate_of: dupOf }).eq('id', invoiceId);
  await refreshInvoiceLinks(invoiceId);
}

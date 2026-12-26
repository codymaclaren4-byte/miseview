'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace';
import { localToday } from '@/lib/pnl/freeze';
import { reportError } from '@/lib/errors/report';
import { loadClaims } from '@/lib/claims/load';
import { shortClaim } from '@/core/claims';
import { Decimal, parseAmount } from '@/core/decimal';
import { dbNum } from '@/lib/supabase/numeric';
import { normalizeAmount } from '@/core/quantity';

export type Result = { ok: true; message?: string } | { ok: false; error: string };

const FAIL: Result = { ok: false, error: 'That didn’t save. Please try again.' };
const ids = z.array(z.uuid()).min(1).max(200);

async function team() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') return null;
  const supabase = await createClient();
  const { data: org } = await supabase.from('organizations').select('timezone').eq('id', ws.org.id).single();
  return { ws, supabase, today: localToday(org?.timezone) };
}

const done = (message?: string): Result => { revalidatePath('/credits'); revalidatePath('/'); return { ok: true, message }; };

/**
 * Turn found problems into a credit request (saved as "ready to send"). The problems are found again on the server, so
 * the amounts always come from the invoices, never from the browser.
 */
export async function startRequest(keys: string[]): Promise<Result> {
  const p = z.array(z.string().min(3).max(120)).min(1).max(200).safeParse(keys);
  if (!p.success) return { ok: false, error: 'Choose at least one problem.' };
  const t = await team();
  if (!t) return { ok: false, error: 'Only owners, managers and chefs can ask for credits.' };
  const data = await loadClaims(t.supabase, t.ws.org.id, t.today);
  const chosen = data.problems.filter((x) => p.data.includes(x.key));
  if (chosen.length === 0) return { ok: false, error: 'Those problems were already handled. Refresh the page.' };
  const { error } = await t.supabase.from('supplier_claims').insert(chosen.map((x) => ({
    org_id: t.ws.org.id, invoice_id: x.invoiceId, invoice_line_id: x.lineId, detection_key: x.key, kind: x.kind, supplier_name: x.supplierName,
    amount: dbNum(x.amount, 2)!, detail: x.detail, status: 'open', created_by: t.ws.user.id,
  })));
  if (error) { if (error.code !== '23505') await reportError('claims', 'start', error); return FAIL; }
  return done();
}

/** "Not an error": remembered, so it isn't suggested again. */
export async function dismissProblem(problemKey: string): Promise<Result> {
  const t = await team();
  if (!t) return { ok: false, error: 'Only owners, managers and chefs can do this.' };
  const data = await loadClaims(t.supabase, t.ws.org.id, t.today);
  const x = data.problems.find((q) => q.key === problemKey);
  if (!x) return { ok: false, error: 'That problem was already handled. Refresh the page.' };
  const { error } = await t.supabase.from('supplier_claims').insert({
    org_id: t.ws.org.id, invoice_id: x.invoiceId, invoice_line_id: x.lineId, detection_key: x.key, kind: x.kind, supplier_name: x.supplierName,
    amount: dbNum(x.amount, 2)!, detail: x.detail, status: 'dismissed', resolved_at: new Date().toISOString(), note: 'Not an error', created_by: t.ws.user.id,
  });
  if (error) { if (error.code !== '23505') await reportError('claims', 'dismiss', error); return FAIL; }
  return done();
}

/** An item short or damaged on delivery, marked from the invoice page: quantity × the printed unit price. */
export async function markShort(input: { lineId: string; quantity: string; kind: 'short' | 'damaged' }): Promise<Result> {
  const p = z.object({ lineId: z.uuid(), quantity: z.string().trim().min(1).max(20), kind: z.enum(['short', 'damaged']) }).safeParse(input);
  if (!p.success) return { ok: false, error: 'Enter how many.' };
  const t = await team();
  if (!t) return { ok: false, error: 'Only owners, managers and chefs can do this.' };
  const qText = normalizeAmount(p.data.quantity);
  if (!qText) return { ok: false, error: 'Enter how many, e.g. 1 or 2.5.' };
  const { data: l } = await t.supabase.from('invoice_lines')
    .select('id, invoice_id, position, kind, description, item_code, ingredient_id, quantity::text, quantity_unit, unit_price::text, line_total::text, pack_text, catch_weight, invoices!inner(id, status, supplier_name, supplier_id, invoice_number, invoice_date, created_at)')
    .eq('id', p.data.lineId).eq('org_id', t.ws.org.id).maybeSingle();
  if (!l) return { ok: false, error: 'That line wasn’t found. Refresh the page.' };
  const inv = l.invoices;
  if (inv.status !== 'approved') return { ok: false, error: 'Approve the invoice first, so the claim uses the checked numbers.' };
  const c = shortClaim(
    { id: inv.id, supplierKey: inv.supplier_id, supplierName: inv.supplier_name, invoiceNumber: inv.invoice_number, invoiceDate: inv.invoice_date, subtotal: null, tax: null, total: null, createdAt: inv.created_at },
    { id: l.id, invoiceId: l.invoice_id, position: l.position, kind: l.kind, description: l.description, itemCode: l.item_code, ingredientId: l.ingredient_id,
      quantity: parseAmount(l.quantity), quantityUnit: l.quantity_unit, unitPrice: parseAmount(l.unit_price), lineTotal: parseAmount(l.line_total), packText: l.pack_text, catchWeight: l.catch_weight },
    new Decimal(qText), p.data.kind);
  if ('error' in c) return { ok: false, error: c.error };
  const { error } = await t.supabase.from('supplier_claims').insert({
    org_id: t.ws.org.id, invoice_id: inv.id, invoice_line_id: l.id, detection_key: c.key, kind: c.kind, supplier_name: c.supplierName,
    amount: dbNum(c.amount, 2)!, quantity: dbNum(new Decimal(qText), 6), detail: c.detail, status: 'open', created_by: t.ws.user.id,
  });
  if (error?.code === '23505') return { ok: false, error: `This line is already marked ${p.data.kind}. See Supplier credits.` };
  if (error) { await reportError('claims', 'short', error); return FAIL; }
  revalidatePath(`/invoices/${inv.id}`);
  return done(`Added to Supplier credits: ${c.title}.`);
}

/** The request was sent (by the restaurant, from its own email): start waiting for the credit. */
export async function markSent(claimIds: string[]): Promise<Result> {
  const p = ids.safeParse(claimIds);
  if (!p.success) return FAIL;
  const t = await team();
  if (!t) return { ok: false, error: 'Only owners, managers and chefs can do this.' };
  const { error } = await t.supabase.from('supplier_claims').update({ status: 'requested', requested_at: new Date().toISOString() })
    .eq('org_id', t.ws.org.id).eq('status', 'open').in('id', p.data);
  if (error) { await reportError('claims', 'sent', error); return FAIL; }
  return done();
}

/** Take a claim out of a request before it's sent, or give up on one the supplier won't credit. */
export async function dropClaim(claimId: string, why: 'removed' | 'gave_up'): Promise<Result> {
  if (!z.uuid().safeParse(claimId).success) return FAIL;
  const t = await team();
  if (!t) return { ok: false, error: 'Only owners, managers and chefs can do this.' };
  const { error } = await t.supabase.from('supplier_claims')
    .update({ status: 'dismissed', resolved_at: new Date().toISOString(), note: why === 'removed' ? 'Taken out of the request' : 'Supplier didn’t credit it' })
    .eq('org_id', t.ws.org.id).eq('id', claimId).in('status', ['open', 'requested']);
  if (error) { await reportError('claims', 'drop', error); return FAIL; }
  return done();
}

/** Bring back something marked "not an error" or dropped. */
export async function restoreClaim(claimId: string): Promise<Result> {
  if (!z.uuid().safeParse(claimId).success) return FAIL;
  const t = await team();
  if (!t) return { ok: false, error: 'Only owners, managers and chefs can do this.' };
  const { data: c } = await t.supabase.from('supplier_claims').select('requested_at').eq('org_id', t.ws.org.id).eq('id', claimId).eq('status', 'dismissed').maybeSingle();
  if (!c) return { ok: false, error: 'That wasn’t found. Refresh the page.' };
  const { error } = await t.supabase.from('supplier_claims').update({ status: c.requested_at ? 'requested' : 'open', resolved_at: null, note: null })
    .eq('org_id', t.ws.org.id).eq('id', claimId);
  if (error) { await reportError('claims', 'restore', error); return FAIL; }
  return done();
}

/**
 * The credit arrived. Either confirm a credit MiseView found on a later invoice (its amount and where it came from are
 * read from that invoice on the server), or type the amount credited (e.g. a refund or a statement credit).
 */
export async function markCredited(input: { claimId: string; amount?: string; creditInvoiceId?: string | null; creditLineId?: string | null }): Promise<Result> {
  const p = z.object({ claimId: z.uuid(), amount: z.string().trim().max(20).optional(), creditInvoiceId: z.uuid().nullish(), creditLineId: z.uuid().nullish() }).safeParse(input);
  if (!p.success) return FAIL;
  const t = await team();
  if (!t) return { ok: false, error: 'Only owners, managers and chefs can do this.' };
  let amount: Decimal | null = null, creditInvoiceId: string | null = null, creditLineId: string | null = null;
  if (p.data.creditInvoiceId) {
    const data = await loadClaims(t.supabase, t.ws.org.id, t.today);
    const found = data.creditFound.get(p.data.claimId);
    if (!found || found.invoiceId !== p.data.creditInvoiceId || (found.lineId ?? null) !== (p.data.creditLineId ?? null)) {
      return { ok: false, error: 'That credit is no longer available. Refresh the page.' };
    }
    amount = found.amount; creditInvoiceId = found.invoiceId; creditLineId = found.lineId;
  } else {
    amount = parseAmount((p.data.amount ?? '').replace(/^\$/, '').replace(/,/g, ''));
    if (!amount || amount.isNegative() || amount.greaterThanOrEqualTo(1_000_000)) return { ok: false, error: 'Enter the amount credited, e.g. 13.00.' };
  }
  const { error, count } = await t.supabase.from('supplier_claims')
    .update({ status: 'credited', credited_amount: dbNum(amount, 2), credit_invoice_id: creditInvoiceId, credit_line_id: creditLineId, resolved_at: new Date().toISOString() }, { count: 'exact' })
    .eq('org_id', t.ws.org.id).eq('id', p.data.claimId).eq('status', 'requested');
  if (error) { await reportError('claims', 'credited', error); return FAIL; }
  if (!count) return { ok: false, error: 'Mark the request as sent first.' };
  return done();
}

/** Where credit requests to this supplier go (optional). */
export async function saveClaimsEmail(supplierId: string, email: string): Promise<Result> {
  const p = z.object({ supplierId: z.uuid(), email: z.union([z.literal(''), z.email('Enter an email address, e.g. credits@supplier.com.').max(254)]) }).safeParse({ supplierId, email: email.trim() });
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the email address.' };
  const t = await team();
  if (!t) return { ok: false, error: 'Only owners, managers and chefs can do this.' };
  const { error } = await t.supabase.from('suppliers').update({ claims_email: p.data.email || null }).eq('org_id', t.ws.org.id).eq('id', p.data.supplierId);
  if (error) { await reportError('claims', 'email', error); return FAIL; }
  return done('Saved.');
}

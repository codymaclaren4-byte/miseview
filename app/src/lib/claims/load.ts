import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { fetchAll } from '@/lib/supabase/paging';
import { addDays } from '@/core/costing';
import { parseAmount } from '@/core/decimal';
import { creditCandidates, findProblems, matchCredits, type ClaimInvoice, type ClaimKind, type ClaimLine, type CreditCandidate, type Problem } from '@/core/claims';

/** How far back MiseView looks for problems, and how much older history it uses for "the last two orders". */
export const LOOK_BACK_DAYS = 90;
const HISTORY_DAYS = 180;

export type SavedClaim = {
  id: string; invoiceId: string; lineId: string | null; key: string; kind: ClaimKind; supplierName: string | null; amount: string;
  quantity: string | null; detail: string; status: 'open' | 'requested' | 'credited' | 'dismissed'; requestedAt: string | null;
  resolvedAt: string | null; creditedAmount: string | null; creditInvoiceId: string | null; creditLineId: string | null; note: string | null; createdAt: string;
  invoiceNumber: string | null; invoiceDate: string | null; supplierId: string | null;
};

export type ClaimsData = {
  since: string;
  problems: Problem[];                       // found and not yet acted on
  claims: SavedClaim[];                      // everything acted on (any status)
  creditFound: Map<string, CreditCandidate>; // requested claim id -> a matching credit that arrived
  invoices: Map<string, ClaimInvoice & { supplierId: string | null }>;
  suppliers: Map<string, { name: string; claimsEmail: string | null }>;
};

const key = (supplierId: string | null, name: string | null) => supplierId ?? (name ? `name:${name.trim().toLowerCase().replace(/\s+/g, ' ')}` : null);

/** Approved invoices and their lines, from `from` on (the reviewed reading of what each supplier printed). */
async function loadInvoices(supabase: SupabaseClient<Database>, orgId: string, from: string, invoiceId?: string) {
  const invRows = await fetchAll((a, b) => {
    let q = supabase.from('invoices').select('id, supplier_id, supplier_name, invoice_number, invoice_date, subtotal::text, tax::text, total::text, created_at')
      .eq('org_id', orgId).eq('status', 'approved').gte('invoice_date', from);
    if (invoiceId) q = q.eq('id', invoiceId);
    return q.order('id').range(a, b);
  });
  const invoices: (ClaimInvoice & { supplierId: string | null })[] = invRows.map((r) => ({
    id: r.id, supplierId: r.supplier_id, supplierKey: key(r.supplier_id, r.supplier_name), supplierName: r.supplier_name, invoiceNumber: r.invoice_number,
    invoiceDate: r.invoice_date, subtotal: parseAmount(r.subtotal), tax: parseAmount(r.tax), total: parseAmount(r.total), createdAt: r.created_at,
  }));
  const lineRows = invoices.length === 0 ? [] : await fetchAll((a, b) => {
    let q = supabase.from('invoice_lines')
      .select('id, invoice_id, position, kind, description, item_code, ingredient_id, quantity::text, quantity_unit, unit_price::text, line_total::text, pack_text, catch_weight, invoices!inner(status, invoice_date)')
      .eq('org_id', orgId).eq('invoices.status', 'approved').gte('invoices.invoice_date', from);
    if (invoiceId) q = q.eq('invoice_id', invoiceId);
    return q.order('id').range(a, b);
  });
  const lines: ClaimLine[] = lineRows.map((l) => ({
    id: l.id, invoiceId: l.invoice_id, position: l.position, kind: l.kind, description: l.description, itemCode: l.item_code, ingredientId: l.ingredient_id,
    quantity: parseAmount(l.quantity), quantityUnit: l.quantity_unit, unitPrice: parseAmount(l.unit_price), lineTotal: parseAmount(l.line_total),
    packText: l.pack_text, catchWeight: l.catch_weight,
  }));
  return { invoices, lines };
}

/** Everything the Supplier credits page needs. Caller must be an owner, manager or chef (RLS also enforces this). */
export async function loadClaims(supabase: SupabaseClient<Database>, orgId: string, today: string): Promise<ClaimsData> {
  const since = addDays(today, -LOOK_BACK_DAYS);
  const [{ invoices, lines }, claimRows, supplierRows] = await Promise.all([
    loadInvoices(supabase, orgId, addDays(today, -(LOOK_BACK_DAYS + HISTORY_DAYS))),
    fetchAll((a, b) => supabase.from('supplier_claims')
      .select('id, invoice_id, invoice_line_id, detection_key, kind, supplier_name, amount::text, quantity::text, detail, status, requested_at, resolved_at, credited_amount::text, credit_invoice_id, credit_line_id, note, created_at, invoices!supplier_claims_invoice_id_fkey(invoice_number, invoice_date, supplier_id)')
      .eq('org_id', orgId).order('id').range(a, b)),
    fetchAll((a, b) => supabase.from('suppliers').select('id, name, claims_email').eq('org_id', orgId).order('id').range(a, b)),
  ]);
  const claims: SavedClaim[] = claimRows.map((c) => ({
    id: c.id, invoiceId: c.invoice_id, lineId: c.invoice_line_id, key: c.detection_key, kind: c.kind as ClaimKind, supplierName: c.supplier_name, amount: c.amount,
    quantity: c.quantity, detail: c.detail, status: c.status as SavedClaim['status'], requestedAt: c.requested_at, resolvedAt: c.resolved_at,
    creditedAmount: c.credited_amount, creditInvoiceId: c.credit_invoice_id, creditLineId: c.credit_line_id, note: c.note, createdAt: c.created_at,
    invoiceNumber: c.invoices?.invoice_number ?? null, invoiceDate: c.invoices?.invoice_date ?? null, supplierId: c.invoices?.supplier_id ?? null,
  }));
  const acted = new Set(claims.map((c) => c.key));
  const problems = findProblems(invoices, lines, since).filter((p) => !acted.has(p.key));

  // Credits that arrived for requests still waiting (never applied automatically: the person confirms).
  const invBy = new Map(invoices.map((i) => [i.id, i]));
  const waiting = claims.filter((c) => c.status === 'requested').map((c) => ({
    id: c.id, supplierKey: key(c.supplierId, c.supplierName), amount: parseAmount(c.amount)!, invoiceDate: c.invoiceDate, invoiceId: c.invoiceId,
  }));
  // A credit already used for a claim (that line, or the whole credit memo) is never offered again.
  const used = new Set(claims.filter((c) => c.status === 'credited' && c.creditInvoiceId).map((c) => `${c.creditInvoiceId}:${c.creditLineId ?? ''}`));
  const creditFound = matchCredits(waiting, creditCandidates(invoices, lines), used);

  return {
    since, problems, claims, creditFound, invoices: invBy,
    suppliers: new Map(supplierRows.map((s) => [s.id, { name: s.name, claimsEmail: s.claims_email }])),
  };
}

/** Problems found on one invoice (for the invoice page), with history from before it. */
export async function problemsForInvoice(supabase: SupabaseClient<Database>, orgId: string, invoiceId: string, invoiceDate: string): Promise<Problem[]> {
  const { invoices, lines } = await loadInvoices(supabase, orgId, addDays(invoiceDate, -HISTORY_DAYS));
  const { data: acted } = await supabase.from('supplier_claims').select('detection_key').eq('org_id', orgId).eq('invoice_id', invoiceId);
  const done = new Set((acted ?? []).map((a) => a.detection_key));
  return findProblems(invoices, lines, invoiceDate).filter((p) => p.invoiceId === invoiceId && !done.has(p.key));
}

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { Decimal, parseAmount } from '@/core/decimal';
import { eventTotals, type Adjustment, type EventCategory, type EventTotals, type StoredStatus } from '@/core/events';
import { weekStart } from '@/core/costing';

type DB = SupabaseClient<Database>;
export type InvoiceRow = Database['public']['Tables']['event_invoices']['Row'];
export type LineRow = Database['public']['Tables']['event_invoice_lines']['Row'];
export type PaymentRow = Database['public']['Tables']['event_invoice_payments']['Row'];
export type Loaded = { invoice: InvoiceRow; lines: LineRow[]; payments: PaymentRow[]; totals: EventTotals };

const dec = (v: unknown) => parseAmount(v) ?? new Decimal(0);
const adj = (kind: string | null, value: unknown): Adjustment => (kind === 'amount' || kind === 'percent') && parseAmount(value) ? { kind, value: parseAmount(value)! } : null;

/** Totals worked out again from the stored inputs (the engine is the source of truth, not the stored totals). */
export function totalsOf(invoice: InvoiceRow, lines: LineRow[], payments: PaymentRow[]): EventTotals {
  return eventTotals({
    lines: lines.map((l) => ({ quantity: dec(l.quantity), unitPrice: dec(l.unit_price), category: l.category as EventCategory, taxable: l.taxable })),
    discount: adj(invoice.discount_kind, invoice.discount_value),
    servicePct: parseAmount(invoice.service_pct), serviceTaxable: invoice.service_taxable,
    taxPct: parseAmount(invoice.tax_pct),
    gratuity: adj(invoice.gratuity_kind, invoice.gratuity_value),
    payments: payments.filter((p) => !p.removed_at).map((p) => dec(p.amount)),
  });
}

/** One invoice with its lines and active payments, read with the person's own access (RLS). */
export async function loadInvoice(supabase: DB, orgId: string, id: string): Promise<Loaded | null> {
  const [{ data: invoice }, { data: lines }, { data: payments }] = await Promise.all([
    supabase.from('event_invoices').select('*').eq('org_id', orgId).eq('id', id).is('deleted_at', null).maybeSingle(),
    supabase.from('event_invoice_lines').select('*').eq('org_id', orgId).eq('invoice_id', id).order('position'),
    supabase.from('event_invoice_payments').select('*').eq('org_id', orgId).eq('invoice_id', id).is('removed_at', null).order('paid_on').order('created_at'),
  ]);
  if (!invoice) return null;
  return { invoice, lines: lines ?? [], payments: payments ?? [], totals: totalsOf(invoice, lines ?? [], payments ?? []) };
}

export const status = (i: InvoiceRow) => i.status as StoredStatus;

/**
 * Finished P&L weeks that an event on these dates falls in. Those weeks are frozen snapshots: they are never changed
 * automatically; the P&L shows they have newer data and the owner chooses to recalculate.
 */
export async function frozenWeeksFor(supabase: DB, orgId: string, dates: string[]): Promise<string[]> {
  const { data: org } = await supabase.from('organizations').select('week_starts_on').eq('id', orgId).maybeSingle();
  const weeks = [...new Set(dates.filter(Boolean).map((d) => weekStart(d, org?.week_starts_on ?? 1)))];
  if (!weeks.length) return [];
  const { data } = await supabase.from('pnl_weeks').select('week_start').eq('org_id', orgId).in('week_start', weeks);
  return [...new Set((data ?? []).map((r) => r.week_start))].sort();
}

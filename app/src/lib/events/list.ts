import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { fetchAll } from '@/lib/supabase/paging';
import { Decimal, parseAmount } from '@/core/decimal';
import { shownStatus, type EventCategory, type ShownStatus, type StoredStatus } from '@/core/events';

export const FILTERS = [
  { id: 'all', label: 'All' }, { id: 'draft', label: 'Drafts' }, { id: 'sent', label: 'Sent' }, { id: 'overdue', label: 'Overdue' },
  { id: 'paid', label: 'Paid' }, { id: 'void', label: 'Void' },
] as const;
export type FilterId = (typeof FILTERS)[number]['id'];
export const STATUS_LABEL: Record<ShownStatus, { label: string; badge: string }> = {
  draft: { label: 'Draft', badge: 'badge-neutral' }, sent: { label: 'Sent', badge: 'badge-info' }, partly_paid: { label: 'Partly paid', badge: 'badge-info' },
  overdue: { label: 'Overdue', badge: 'badge-bad' }, paid: { label: 'Paid', badge: 'badge-ok' }, void: { label: 'Void', badge: 'badge-neutral' },
};

export type ListRow = {
  id: string; number: string; shown: ShownStatus; stored: StoredStatus; customer: string; company: string | null; email: string | null; phone: string | null;
  event: string; eventDate: string; location: string; guests: number | null; issueDate: string; dueDate: string;
  subtotal: Decimal; discount: Decimal; service: Decimal; tax: Decimal; gratuity: Decimal; total: Decimal; paid: Decimal; balance: Decimal;
  sales: Record<EventCategory, Decimal>;
};

const dec = (v: unknown) => parseAmount(v) ?? new Decimal(0);

/** All of a restaurant's event invoices (not deleted drafts), newest event first, filtered and searched. */
export async function listInvoices(supabase: SupabaseClient<Database>, orgId: string, today: string, filter: FilterId, q: string): Promise<ListRow[]> {
  const [invoices, payments, lines, { data: locs }] = await Promise.all([
    fetchAll((a, b) => supabase.from('event_invoices').select('id, invoice_number, status, customer_name, customer_company, customer_email, customer_phone, event_name, event_date, location_id, guest_count, issue_date, due_date, subtotal, discount_amount, service_amount, tax_amount, gratuity_amount, total')
      .eq('org_id', orgId).is('deleted_at', null).order('event_date', { ascending: false }).order('id').range(a, b)),
    fetchAll((a, b) => supabase.from('event_invoice_payments').select('invoice_id, amount').eq('org_id', orgId).is('removed_at', null).order('id').range(a, b)),
    fetchAll((a, b) => supabase.from('event_invoice_lines').select('invoice_id, category, net_amount').eq('org_id', orgId).order('id').range(a, b)),
    supabase.from('locations').select('id, name').eq('org_id', orgId),
  ]);
  const paid = new Map<string, Decimal>();
  for (const p of payments) paid.set(p.invoice_id, (paid.get(p.invoice_id) ?? new Decimal(0)).plus(dec(p.amount)));
  const sales = new Map<string, Record<EventCategory, Decimal>>();
  for (const l of lines) {
    const s = sales.get(l.invoice_id) ?? { food: new Decimal(0), alcohol: new Decimal(0), not_sales: new Decimal(0) };
    s[l.category as EventCategory] = s[l.category as EventCategory].plus(dec(l.net_amount));
    sales.set(l.invoice_id, s);
  }
  const locName = new Map((locs ?? []).map((l) => [l.id, l.name]));
  const needle = q.trim().toLowerCase();
  return invoices.map((i): ListRow => {
    const total = dec(i.total);
    const p = paid.get(i.id) ?? new Decimal(0);
    const s = sales.get(i.id) ?? { food: new Decimal(0), alcohol: new Decimal(0), not_sales: new Decimal(0) };
    const service = dec(i.service_amount);
    return {
      id: i.id, number: i.invoice_number, stored: i.status as StoredStatus, shown: shownStatus(i.status as StoredStatus, i.due_date, today, total, p),
      customer: i.customer_name, company: i.customer_company, email: i.customer_email, phone: i.customer_phone,
      event: i.event_name, eventDate: i.event_date, location: locName.get(i.location_id) ?? '', guests: i.guest_count, issueDate: i.issue_date, dueDate: i.due_date,
      subtotal: dec(i.subtotal), discount: dec(i.discount_amount), service, tax: dec(i.tax_amount), gratuity: dec(i.gratuity_amount), total, paid: p,
      balance: i.status === 'void' ? new Decimal(0) : total.minus(p),
      sales: { ...s, not_sales: s.not_sales.plus(service) },
    };
  }).filter((r) => {
    if (filter === 'overdue' && r.shown !== 'overdue') return false;
    if (filter === 'sent' && r.stored !== 'sent') return false;
    if ((filter === 'draft' || filter === 'paid' || filter === 'void') && r.stored !== filter) return false;
    if (!needle) return true;
    return [r.customer, r.company, r.event, r.number, r.email].some((x) => x?.toLowerCase().includes(needle));
  });
}

export const parseFilter = (s: string | undefined): FilterId => (FILTERS.some((f) => f.id === s) ? (s as FilterId) : 'all');

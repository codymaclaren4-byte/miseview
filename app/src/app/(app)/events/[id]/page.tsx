import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { localToday } from '@/lib/pnl/freeze';
import { formatDate, formatMoney } from '@/core/format';
import { Decimal, parseAmount } from '@/core/decimal';
import { shownStatus, type EventCategory } from '@/core/events';
import { loadInvoice, status } from '@/lib/events/invoice';
import { STATUS_LABEL } from '@/lib/events/list';
import { EventEditor } from '../EventEditor';
import { EventActions } from '../EventActions';

export const metadata: Metadata = { title: 'Event invoice' };

const str = (v: number | null) => (v === null || v === undefined ? '' : String(v));

export default async function EventInvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') redirect('/');
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const supabase = await createClient();
  const [inv, { data: org }, { data: locations }] = await Promise.all([
    loadInvoice(supabase, ws.org.id, id),
    supabase.from('organizations').select('name, timezone, currency').eq('id', ws.org.id).single(),
    supabase.from('locations').select('id, name, active').eq('org_id', ws.org.id).order('name'),
  ]);
  if (!inv) notFound();
  const i = inv.invoice;
  const t = inv.totals;
  const currency = org?.currency ?? 'USD';
  const today = localToday(org?.timezone);
  const shown = shownStatus(status(i), i.due_date, today, t.total, t.paid);
  const money = (d: Decimal) => formatMoney(d.toFixed(2), currency);
  // Locations to choose from: open ones, plus the invoice's own even if it was closed since.
  const locs = (locations ?? []).filter((l) => l.active || l.id === i.location_id).map((l) => ({ id: l.id, name: l.name }));
  const mailto = i.customer_email
    ? `mailto:${encodeURIComponent(i.customer_email)}?subject=${encodeURIComponent(`Invoice ${i.invoice_number} from ${org?.name ?? ''}`)}&body=${encodeURIComponent(
      `Hi ${i.customer_name},\n\nThank you for choosing ${org?.name ?? 'us'} for ${i.event_name} on ${formatDate(i.event_date)}. Your invoice ${i.invoice_number} is attached.\n\nTotal: ${money(t.total)}\nBalance due: ${money(t.balance)} by ${formatDate(i.due_date)}\n\n`)}`
    : null;

  return (
    <div className="page wide">
      {sp.saved === '1' && <p className="notice ok">Draft saved as {i.invoice_number}.</p>}
      {sp.saved === 'copy' && <p className="notice ok">This is a copy ({i.invoice_number}). Check the event date and guest count, then save.</p>}
      {sp.notice && <p className="notice">{sp.notice.slice(0, 400)}</p>}
      <header className="page-head row">
        <div>
          <p className="eyebrow"><Link href="/events">Event invoices</Link></p>
          <h1 className="h3">{i.invoice_number} · {i.event_name}</h1>
          <p className="muted small">
            <span className={`badge ${STATUS_LABEL[shown].badge}`}>{STATUS_LABEL[shown].label}</span>{' '}
            {i.customer_name} · event {formatDate(i.event_date)} · total {money(t.total)}{i.status !== 'void' && <> · balance {money(t.balance)}</>}
          </p>
        </div>
      </header>
      {i.status === 'void' && <p className="notice warn-notice">Void since {formatDate(i.voided_at)}: {i.void_reason}. It no longer counts in your sales and can’t be changed. Duplicate it to start a new invoice.</p>}
      {i.status === 'draft' && <p className="notice">Draft: not counted in your sales yet. Mark it sent when you send it to the customer.</p>}

      <EventActions id={i.id} status={status(i)} balanceText={money(t.balance)} hasBalance={t.balance.greaterThan(0) && i.status !== 'void'} today={today} mailto={mailto}
        payments={inv.payments.map((p) => ({ id: p.id, kind: p.kind, paidOn: formatDate(p.paid_on), amountText: money(parseAmount(p.amount) ?? new Decimal(0)), method: p.method, reference: p.reference }))} />

      <EventEditor isNew={false} readOnly={i.status === 'void'} paid={t.paid.toFixed(2)} currency={currency} locations={locs}
        initial={{
          id: i.id, invoiceNumber: i.invoice_number, locationId: i.location_id, customerName: i.customer_name, customerCompany: i.customer_company ?? '',
          customerEmail: i.customer_email ?? '', customerPhone: i.customer_phone ?? '', billingAddress: i.billing_address ?? '',
          eventName: i.event_name, eventDate: i.event_date, guestCount: str(i.guest_count), issueDate: i.issue_date, dueDate: i.due_date,
          discountKind: (i.discount_kind as 'amount' | 'percent' | null) ?? 'amount', discountValue: str(i.discount_value),
          servicePct: str(i.service_pct), serviceTaxable: i.service_taxable, taxPct: str(i.tax_pct),
          gratuityKind: (i.gratuity_kind as 'amount' | 'percent' | null) ?? 'amount', gratuityValue: str(i.gratuity_value),
          notes: i.notes ?? '', terms: i.terms ?? '',
          lines: inv.lines.map((l) => ({ description: l.description, quantity: str(l.quantity), unitPrice: (parseAmount(l.unit_price) ?? new Decimal(0)).toFixed(2), perPerson: l.per_person, category: l.category as EventCategory, taxable: l.taxable })),
        }} />
    </div>
  );
}

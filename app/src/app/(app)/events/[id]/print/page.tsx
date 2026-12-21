import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { localToday } from '@/lib/pnl/freeze';
import { Decimal, parseAmount } from '@/core/decimal';
import { formatDate, formatMoney, formatQty } from '@/core/format';
import { PAYMENT_METHODS, shownStatus, type PaymentMethod } from '@/core/events';
import { loadInvoice, status } from '@/lib/events/invoice';
import { PrintButton } from '../../PrintButton';

export const metadata: Metadata = { title: 'Invoice' };

/** The customer's copy: a clean page to print or save as PDF (the app's menus are hidden when printing). */
export default async function PrintInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') redirect('/');
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const supabase = await createClient();
  const [inv, { data: org }, { data: settings }] = await Promise.all([
    loadInvoice(supabase, ws.org.id, id),
    supabase.from('organizations').select('name, currency, timezone').eq('id', ws.org.id).single(),
    supabase.from('event_invoice_settings').select('contact, payment_note').eq('org_id', ws.org.id).maybeSingle(),
  ]);
  if (!inv) notFound();
  const { data: loc } = await supabase.from('locations').select('name, address').eq('id', inv.invoice.location_id).eq('org_id', ws.org.id).maybeSingle();
  const i = inv.invoice;
  const t = inv.totals;
  const currency = org?.currency ?? 'USD';
  const money = (d: Decimal) => formatMoney(d.toFixed(2), currency);
  const shown = shownStatus(status(i), i.due_date, localToday(org?.timezone), t.total, t.paid);
  const pct = (v: number | null) => (v === null ? '' : `${parseAmount(v)!.toFixed()}%`);
  const multiLoc = (loc?.name ?? '') && loc?.name !== org?.name;

  return (
    <div className="page wide">
      <div className="no-print ev-print-bar">
        <Link className="btn btn-ghost" href={`/events/${i.id}`}>Back to invoice</Link>
        <PrintButton />
        <span className="muted small">In the print window, choose “Save as PDF” to get a file you can email.</span>
      </div>
      <article className="ev-doc" aria-label={`Invoice ${i.invoice_number}`}>
        {(shown === 'paid' || shown === 'void') && <div className={`ev-stamp ${shown}`} aria-hidden="true">{shown === 'paid' ? 'PAID' : 'VOID'}</div>}
        <header className="ev-doc-head">
          <div>
            <h1 className="ev-org">{org?.name}</h1>
            {multiLoc && <p>{loc!.name}</p>}
            {loc?.address && <p className="ev-pre">{loc.address}</p>}
            {settings?.contact && <p>{settings.contact}</p>}
          </div>
          <div className="ev-doc-meta">
            <h2>Invoice</h2>
            <dl>
              <div><dt>Number</dt><dd>{i.invoice_number}</dd></div>
              <div><dt>Issued</dt><dd>{formatDate(i.issue_date)}</dd></div>
              <div><dt>Due</dt><dd>{formatDate(i.due_date)}</dd></div>
            </dl>
          </div>
        </header>

        <section className="ev-doc-parties">
          <div>
            <h3>Bill to</h3>
            <p><strong>{i.customer_name}</strong></p>
            {i.customer_company && <p>{i.customer_company}</p>}
            {i.billing_address && <p className="ev-pre">{i.billing_address}</p>}
            {i.customer_email && <p>{i.customer_email}</p>}
            {i.customer_phone && <p>{i.customer_phone}</p>}
          </div>
          <div>
            <h3>Event</h3>
            <p><strong>{i.event_name}</strong></p>
            <p>{formatDate(i.event_date, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
            {i.guest_count !== null && <p>{i.guest_count} guests</p>}
            {loc?.name && <p>{loc.name}</p>}
          </div>
        </section>

        <table className="ev-doc-lines">
          <thead><tr><th scope="col">Description</th><th scope="col" className="num">Qty</th><th scope="col" className="num">Price</th><th scope="col" className="num">Amount</th></tr></thead>
          <tbody>{inv.lines.map((l, n) => (
            <tr key={l.id}>
              <td>{l.description}{l.per_person && <span className="ev-muted"> (per guest)</span>}</td>
              <td className="num">{formatQty(l.quantity)}</td>
              <td className="num">{money(parseAmount(l.unit_price) ?? new Decimal(0))}</td>
              <td className="num">{money(t.lines[n]?.amount ?? new Decimal(0))}</td>
            </tr>
          ))}</tbody>
        </table>

        <dl className="ev-doc-totals">
          <div><dt>Subtotal</dt><dd>{money(t.subtotal)}</dd></div>
          {t.discount.greaterThan(0) && <div><dt>Discount{i.discount_kind === 'percent' ? ` (${pct(i.discount_value)})` : ''}</dt><dd>−{money(t.discount)}</dd></div>}
          {t.service.greaterThan(0) && <div><dt>Service charge ({pct(i.service_pct)})</dt><dd>{money(t.service)}</dd></div>}
          {t.tax.greaterThan(0) && <div><dt>Sales tax ({pct(i.tax_pct)})</dt><dd>{money(t.tax)}</dd></div>}
          {t.gratuity.greaterThan(0) && <div><dt>Gratuity{i.gratuity_kind === 'percent' ? ` (${pct(i.gratuity_value)})` : ''}</dt><dd>{money(t.gratuity)}</dd></div>}
          <div className="grand"><dt>Total</dt><dd>{money(t.total)}</dd></div>
          {inv.payments.map((p) => (
            <div key={p.id} className="ev-paid"><dt>{p.kind === 'deposit' ? 'Deposit' : 'Payment'} received {formatDate(p.paid_on)} · {PAYMENT_METHODS[p.method as PaymentMethod] ?? p.method}</dt><dd>−{money(parseAmount(p.amount) ?? new Decimal(0))}</dd></div>
          ))}
          {i.status !== 'void' && <div className="grand"><dt>{t.balance.isNegative() ? 'Credit' : 'Balance due'}</dt><dd>{money(t.balance.abs())}</dd></div>}
        </dl>

        {i.notes && <section className="ev-doc-note"><h3>Notes</h3><p className="ev-pre">{i.notes}</p></section>}
        {i.terms && <section className="ev-doc-note"><h3>Terms</h3><p className="ev-pre">{i.terms}</p></section>}
        {settings?.payment_note && <section className="ev-doc-note"><h3>How to pay</h3><p className="ev-pre">{settings.payment_note}</p></section>}
        {i.status === 'void' && <p className="ev-doc-note">This invoice was voided on {formatDate(i.voided_at)}: {i.void_reason}</p>}
      </article>
    </div>
  );
}

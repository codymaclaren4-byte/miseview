import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { localToday } from '@/lib/pnl/freeze';
import { Decimal } from '@/core/decimal';
import { formatDate, formatMoney } from '@/core/format';
import { FILTERS, STATUS_LABEL, listInvoices, parseFilter } from '@/lib/events/list';
import { EventSettings } from './EventSettings';

export const metadata: Metadata = { title: 'Event invoices' };

export default async function EventsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') redirect('/');
  const sp = await searchParams;
  const filter = parseFilter(sp.status);
  const q = (sp.q ?? '').slice(0, 100);
  const supabase = await createClient();
  const [{ data: org }, { data: settings }] = await Promise.all([
    supabase.from('organizations').select('timezone, currency').eq('id', ws.org.id).single(),
    supabase.from('event_invoice_settings').select('prefix, contact, payment_note, default_terms_days').eq('org_id', ws.org.id).maybeSingle(),
  ]);
  const today = localToday(org?.timezone);
  const currency = org?.currency ?? 'USD';
  const [rows, all] = await Promise.all([
    listInvoices(supabase, ws.org.id, today, filter, q),
    filter === 'all' && !q ? Promise.resolve(null) : listInvoices(supabase, ws.org.id, today, 'all', ''),
  ]);
  const everything = all ?? rows;
  const sum = (xs: Decimal[]) => xs.reduce((a, x) => a.plus(x), new Decimal(0));
  const open = everything.filter((r) => r.stored === 'sent');
  const overdue = everything.filter((r) => r.shown === 'overdue');
  const month = today.slice(0, 7);
  const issuedThisMonth = everything.filter((r) => (r.stored === 'sent' || r.stored === 'paid') && r.eventDate.startsWith(month));
  const money = (d: Decimal) => formatMoney(d.toFixed(2), currency);
  const href = (p: { status?: string; q?: string }) => {
    const s = new URLSearchParams();
    const st = p.status ?? filter; const qq = p.q ?? q;
    if (st !== 'all') s.set('status', st);
    if (qq) s.set('q', qq);
    const str = s.toString();
    return str ? `?${str}` : '?';
  };

  return (
    <div className="page wide">
      {sp.deleted && <p className="notice ok">Draft deleted.</p>}
      <header className="page-head row">
        <div>
          <p className="eyebrow">Events</p>
          <h1 className="h3">Event invoices</h1>
          <p className="muted small">Bill private events, catering and buyouts that don’t go through your POS. Once sent, an invoice counts in your sales on the event date, so the P&amp;L and food cost % include it.</p>
        </div>
        <div className="head-actions">
          <Link className="btn" href="/events/new">New event invoice</Link>
          <a className="btn btn-ghost" href={`/events/export${href({}).replace(/^\?$/, '')}`} download>Download CSV</a>
        </div>
      </header>

      <dl className="kpis">
        <div><dt>Waiting to be paid</dt><dd className="tnum">{money(sum(open.map((r) => r.balance)))}<small>{open.length} sent invoice{open.length === 1 ? '' : 's'}</small></dd></div>
        <div><dt>Overdue</dt><dd className={`tnum${overdue.length ? ' bad' : ''}`}>{money(sum(overdue.map((r) => r.balance)))}<small>{overdue.length} past the due date</small></dd></div>
        <div><dt>Event sales this month</dt><dd className="tnum">{money(sum(issuedThisMonth.map((r) => r.sales.food.plus(r.sales.alcohol))))}<small>food + bar drinks, events dated this month</small></dd></div>
        <div><dt>Of which food</dt><dd className="tnum">{money(sum(issuedThisMonth.map((r) => r.sales.food)))}<small>counts toward food cost %</small></dd></div>
      </dl>

      <nav className="filters" aria-label="Filter event invoices">
        <div className="tabs">
          {FILTERS.map((f) => (
            <Link key={f.id} href={href({ status: f.id })} className={`tab${f.id === filter ? ' active' : ''}`} aria-current={f.id === filter ? 'page' : undefined}>{f.label}</Link>
          ))}
        </div>
        <form className="month-filter" action="/events" role="search">
          {filter !== 'all' && <input type="hidden" name="status" value={filter} />}
          <label className="sr-only" htmlFor="ev-q">Search by customer, event or number</label>
          <input id="ev-q" name="q" defaultValue={q} placeholder="Search customer, event, number" className="ev-search" />
          <button type="submit" className="btn btn-ghost btn-sm">Search</button>
          {q && <Link className="inline-link small" href={href({ q: '' })}>Clear</Link>}
        </form>
      </nav>

      {!rows.length ? (
        <p className="muted">{everything.length ? 'No event invoices match.' : 'No event invoices yet. Create one for your next private event, catering order or buyout.'}</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th scope="col">Number</th><th scope="col">Customer</th><th scope="col">Event</th><th scope="col">Event date</th><th scope="col">Status</th><th scope="col" className="num">Total</th><th scope="col" className="num">Balance</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="clickable">
                <td><Link className="inline-link" href={`/events/${r.id}`}>{r.number}</Link></td>
                <td>{r.customer}{r.company && <div className="muted small">{r.company}</div>}</td>
                <td>{r.event}{r.guests !== null && <div className="muted small">{r.guests} guests{r.location ? ` · ${r.location}` : ''}</div>}</td>
                <td className="tnum">{formatDate(r.eventDate)}</td>
                <td><span className={`badge ${STATUS_LABEL[r.shown].badge}`}>{STATUS_LABEL[r.shown].label}</span>{r.shown === 'overdue' && <div className="muted small">due {formatDate(r.dueDate)}</div>}</td>
                <td className="num tnum">{money(r.total)}</td>
                <td className="num tnum">{r.stored === 'void' ? '—' : money(r.balance)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <details className="table-toggle">
        <summary>Invoice settings (number prefix, what’s printed)</summary>
        <EventSettings initial={{ prefix: settings?.prefix ?? 'EV-', contact: settings?.contact ?? '', paymentNote: settings?.payment_note ?? '', defaultTermsDays: settings?.default_terms_days ?? 14 }} />
      </details>
      <p className="fine">How events count: food lines count as food sales (food cost % stays food purchases ÷ food sales), bar drinks as bar sales, and room fees, gift cards, merchandise and the service charge as not sales. Sales tax and gratuity are never sales. If you also ring an event through your POS, don’t invoice the same items here, or they’d be counted twice. MiseView doesn’t take card payments: record payments you received yourself.</p>
    </div>
  );
}

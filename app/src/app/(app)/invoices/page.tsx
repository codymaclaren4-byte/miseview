import type { Metadata } from 'next';
import Link from 'next/link';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { formatDate, formatMoney } from '@/core/format';
import { StatusBadge, type InvoiceStatus } from './status';
import { QueuePoller } from './QueuePoller';

export const metadata: Metadata = { title: 'Invoices' };

const STATUS_FILTERS: { id: string; label: string; statuses: InvoiceStatus[] }[] = [
  { id: 'all', label: 'All', statuses: ['queued', 'processing', 'needs_review', 'approved', 'failed', 'rejected'] },
  { id: 'review', label: 'Needs review', statuses: ['needs_review'] },
  { id: 'reading', label: 'Reading', statuses: ['queued', 'processing'] },
  { id: 'approved', label: 'Approved', statuses: ['approved'] },
  // Includes uploads that never finished (e.g. a phone lost signal), so they can be seen and deleted.
  { id: 'problems', label: 'Problems', statuses: ['failed', 'rejected', 'uploading'] },
];

function monthOptions(count = 24) {
  const out: { id: string; label: string }[] = [];
  const d = new Date();
  d.setUTCDate(1);
  for (let i = 0; i < count; i++) {
    const id = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    out.push({ id, label: d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) });
    d.setUTCMonth(d.getUTCMonth() - 1);
  }
  return out;
}
const isOlderThanHour = (iso: string) => Date.now() - Date.parse(iso) > 3_600_000;
const monthRange = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${ym}-01`, `${ym}-${String(last).padStart(2, '0')}`] as const;
};

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  const sp = await searchParams;
  const canPurchase = ws.org.role !== 'employee';
  if (!canPurchase) {
    return <div className="page"><h1 className="h3">Invoices</h1><p className="muted">Invoices are visible to owners, managers and chefs.</p></div>;
  }
  const status = STATUS_FILTERS.find((s) => s.id === sp.status) ?? STATUS_FILTERS[0];
  const month = sp.month === 'undated' || /^\d{4}-\d{2}$/.test(sp.month ?? '') ? sp.month! : 'all';
  const batch = /^[0-9a-f-]{36}$/.test(sp.batch ?? '') ? sp.batch! : null;

  const supabase = await createClient();
  let q = supabase.from('invoices')
    .select('id, status, supplier_name, invoice_number, invoice_date, total, currency, flags, created_at, locations(name)')
    .eq('org_id', ws.org.id).in('status', status.statuses);
  if (month === 'undated') q = q.is('invoice_date', null);
  else if (month !== 'all') { const [from, to] = monthRange(month); q = q.gte('invoice_date', from).lte('invoice_date', to); }
  if (batch) q = q.eq('batch_id', batch);
  const { data: fetched } = await q
    .order('invoice_date', { ascending: false, nullsFirst: true }).order('created_at', { ascending: false }).limit(500);
  // Uploads still in progress (under an hour old) aren't problems yet.
  const invoices = (fetched ?? []).filter((i) => i.status !== 'uploading' || isOlderThanHour(i.created_at));

  const [{ count: busyCount }, batchRows] = await Promise.all([
    supabase.from('invoices').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).in('status', ['queued', 'processing']),
    batch ? supabase.from('invoices').select('status').eq('batch_id', batch).neq('status', 'uploading') : Promise.resolve({ data: null }),
  ]);
  const batchCounts = batchRows.data ? {
    total: batchRows.data.length,
    reading: batchRows.data.filter((r) => r.status === 'queued' || r.status === 'processing').length,
    review: batchRows.data.filter((r) => r.status === 'needs_review').length,
    problems: batchRows.data.filter((r) => r.status === 'failed' || r.status === 'rejected').length,
  } : null;

  const href = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const merged = { status: status.id, month, batch, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v && v !== 'all') p.set(k, v);
    const s = p.toString();
    return `/invoices${s ? `?${s}` : ''}`;
  };
  const filtered = status.id !== 'all' || month !== 'all' || batch;

  return (
    <div className="page wide">
      {(busyCount ?? 0) > 0 && <QueuePoller />}
      {sp.notice === 'deleted' && <p className="notice">Invoice deleted.</p>}
      <header className="page-head row">
        <div>
          <p className="eyebrow">Purchasing</p>
          <h1 className="h3">Invoices</h1>
        </div>
        <div className="head-actions">
          <Link className="btn btn-ghost" href="/spending">Spending history</Link>
          <Link className="btn btn-ghost" href="/invoices/out">Sold or moved out</Link>
          <Link className="btn" href="/invoices/new">Upload invoices</Link>
        </div>
      </header>

      {batchCounts && (
        <section className="batch-panel" aria-live="polite">
          <strong>{batchCounts.reading > 0 ? `Reading ${batchCounts.total - batchCounts.reading} of ${batchCounts.total}…` : `All ${batchCounts.total} read.`}</strong>
          <span>{batchCounts.review} need review</span>
          {batchCounts.problems > 0 && <span className="bad">{batchCounts.problems} couldn’t be read</span>}
          <span className="muted">You can leave this page; reading continues.</span>
          <Link className="inline-link" href={href({ batch: null })}>Show all invoices</Link>
        </section>
      )}

      <nav className="filters" aria-label="Filter invoices">
        <div className="tabs">
          {STATUS_FILTERS.map((s) => (
            <Link key={s.id} href={href({ status: s.id })} className={`tab${s.id === status.id ? ' active' : ''}`} aria-current={s.id === status.id ? 'page' : undefined}>{s.label}</Link>
          ))}
        </div>
        <form className="month-filter" action="/invoices">
          {status.id !== 'all' && <input type="hidden" name="status" value={status.id} />}
          {batch && <input type="hidden" name="batch" value={batch} />}
          <label className="sr-only" htmlFor="month">Invoice month</label>
          <select id="month" name="month" defaultValue={month}>
            <option value="all">All dates</option>
            <option value="undated">No date yet</option>
            {monthOptions().map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          <button className="btn btn-sm btn-ghost" type="submit">Show</button>
        </form>
      </nav>

      {!invoices?.length ? (
        <section className="empty-panel">
          {filtered ? (
            <><h2 className="h4">No invoices match</h2><p><Link className="inline-link" href="/invoices">Show all invoices</Link></p></>
          ) : (
            <>
              <h2 className="h4">No invoices yet</h2>
              <p className="muted">Upload photos or PDFs of supplier invoices, one at a time or dozens at once. MiseView reads every line, checks the math, and asks you to review before anything counts toward your costs.</p>
              <p><Link className="btn" href="/invoices/new">Upload invoices</Link></p>
            </>
          )}
        </section>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th scope="col">Invoice date</th><th scope="col">Supplier</th><th scope="col">Invoice #</th><th scope="col">Location</th><th scope="col" className="num">Total</th><th scope="col">Status</th></tr>
            </thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id} className="clickable">
                  <td className="tnum">{i.invoice_date ? formatDate(i.invoice_date)
                    : i.status === 'needs_review' || i.status === 'approved' ? <span className="tag tag-warn">No date</span> : <span className="muted">—</span>}</td>
                  <td><Link href={`/invoices/${i.id}`} className="row-link">{i.supplier_name || <span className="muted">{i.status === 'queued' || i.status === 'processing' ? 'Reading…' : 'Unknown supplier'}</span>}</Link></td>
                  <td>{i.invoice_number || '—'}</td>
                  <td>{i.locations?.name ?? '—'}</td>
                  <td className="num tnum">{formatMoney(i.total, i.currency)}</td>
                  <td><StatusBadge status={i.status} />{i.flags.length > 0 && i.status === 'needs_review' ? <span className="flag-count" title="Items to check">{i.flags.length}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="fine">Sorted by the date printed on the invoice. Upload date: open an invoice to see it.</p>
    </div>
  );
}

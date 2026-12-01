import type { Metadata } from 'next';
import Link from 'next/link';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { formatDate, formatMoney } from '@/core/format';
import { StatusBadge } from './status';

export const metadata: Metadata = { title: 'Invoices' };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  const sp = await searchParams;
  const canPurchase = ws.org.role !== 'employee';
  const supabase = await createClient();
  const { data: invoices } = canPurchase
    ? await supabase.from('invoices')
      .select('id, status, supplier_name, invoice_number, invoice_date, total, currency, flags, created_at, locations(name)')
      .eq('org_id', ws.org.id).neq('status', 'uploading').order('created_at', { ascending: false }).limit(200)
    : { data: [] };

  return (
    <div className="page">
      {sp.notice === 'deleted' && <p className="notice">Invoice deleted.</p>}
      <header className="page-head row">
        <div>
          <p className="eyebrow">Purchasing</p>
          <h1 className="h3">Invoices</h1>
        </div>
        {canPurchase && <Link className="btn" href="/invoices/new">Upload invoice</Link>}
      </header>

      {!canPurchase ? (
        <p className="muted">Invoices are visible to owners, managers and chefs.</p>
      ) : !invoices?.length ? (
        <section className="empty-panel">
          <h2 className="h4">No invoices yet</h2>
          <p className="muted">Upload a photo or PDF of a supplier invoice. MiseView reads every line, checks the math, and asks you to review it before anything is used in your costs.</p>
          <p><Link className="btn" href="/invoices/new">Upload your first invoice</Link></p>
        </section>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th scope="col">Supplier</th><th scope="col">Invoice #</th><th scope="col">Date</th><th scope="col">Location</th><th scope="col" className="num">Total</th><th scope="col">Status</th></tr>
            </thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id} className="clickable">
                  <td><Link href={`/invoices/${i.id}`} className="row-link">{i.supplier_name || <span className="muted">Unknown supplier</span>}</Link></td>
                  <td>{i.invoice_number || '—'}</td>
                  <td className="tnum">{formatDate(i.invoice_date)}</td>
                  <td>{i.locations?.name ?? '—'}</td>
                  <td className="num tnum">{formatMoney(i.total, i.currency)}</td>
                  <td><StatusBadge status={i.status} />{i.flags.length > 0 && i.status === 'needs_review' ? <span className="flag-count" title="Items to check">{i.flags.length}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

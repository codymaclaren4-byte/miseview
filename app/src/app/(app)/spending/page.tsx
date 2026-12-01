import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { Decimal, parseAmount } from '@/core/decimal';
import { formatMoney } from '@/core/format';
import { categoryLabel } from '@/core/categories';

export const metadata: Metadata = { title: 'Spending history' };

type Row = { month: string; group_kind: string; group_key: string; group_label: string; amount: string; invoice_count: number };

const monthLabel = (iso: string, style: 'long' | 'short' = 'long') =>
  new Date(`${iso.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString('en-US', { month: style, year: style === 'long' ? 'numeric' : '2-digit', timeZone: 'UTC' });

function lastMonths(n: number) {
  const out: string[] = [];
  const d = new Date();
  d.setUTCDate(1);
  for (let i = 0; i < n; i++) {
    out.unshift(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    d.setUTCMonth(d.getUTCMonth() - 1);
  }
  return out;
}

/** Percentage widths/heights for bars, from exact decimals (display only). */
const share = (v: Decimal, max: Decimal) => (max.isZero() || v.isNegative() ? 0 : Number(v.dividedBy(max).times(100).toFixed(2)));

export default async function SpendingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const sp = await searchParams;
  const months = lastMonths(12);
  const from = `${months[0]}-01`;
  const lastDay = new Date(Date.UTC(Number(months[11].slice(0, 4)), Number(months[11].slice(5)), 0)).getUTCDate();
  const to = `${months[11]}-${String(lastDay).padStart(2, '0')}`;

  const supabase = await createClient();
  const [{ data: raw, error }, { data: exclusions }] = await Promise.all([
    supabase.rpc('spending_by_month', { p_org: ws.org.id, p_from: from, p_to: to }),
    supabase.rpc('spending_exclusions', { p_org: ws.org.id }),
  ]);
  if (error) throw new Error('Could not load spending.');
  const rows = (raw ?? []) as Row[];
  const ym = (r: Row) => r.month.slice(0, 7);

  const totals = months.map((m) => {
    const t = rows.find((r) => ym(r) === m && r.group_kind === 'total');
    return { month: m, amount: t ? parseAmount(t.amount)! : new Decimal(0), count: t?.invoice_count ?? 0 };
  });
  const maxTotal = Decimal.max(new Decimal(0), ...totals.map((t) => t.amount));
  const withData = totals.filter((t) => t.count > 0);
  const selected = /^\d{4}-\d{2}$/.test(sp.month ?? '') && months.includes(sp.month!) ? sp.month! : withData.at(-1)?.month ?? months[11];
  const sel = totals.find((t) => t.month === selected)!;
  const breakdown = (kind: 'category' | 'supplier') => rows
    .filter((r) => ym(r) === selected && r.group_kind === kind)
    .map((r) => ({ key: r.group_key, label: kind === 'category' ? categoryLabel(r.group_label) : r.group_label, amount: parseAmount(r.amount)!, count: r.invoice_count }))
    .sort((a, b) => b.amount.comparedTo(a.amount));
  const categories = breakdown('category');
  const suppliers = breakdown('supplier');
  const maxCat = Decimal.max(new Decimal(0), ...categories.map((c) => c.amount));
  const maxSup = Decimal.max(new Decimal(0), ...suppliers.map((c) => c.amount));
  const ex = (reason: string) => (exclusions ?? []).find((e) => e.reason === reason);
  const pendingReview = ex('needs_review');
  const undated = ex('undated');
  const failed = ex('failed');
  const yearTotal = totals.reduce((s, t) => s.plus(t.amount), new Decimal(0));

  return (
    <div className="page wide">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Purchasing</p>
          <h1 className="h3">Spending history</h1>
          <p className="muted small">What you paid suppliers, by invoice date, from approved invoices. Last 12 months: <strong className="tnum">{formatMoney(yearTotal)}</strong></p>
        </div>
        <Link className="btn btn-ghost" href="/invoices">Invoices</Link>
      </header>

      {((pendingReview?.invoice_count ?? 0) > 0 || (undated?.invoice_count ?? 0) > 0 || (failed?.invoice_count ?? 0) > 0) && (
        <section className="notice" aria-label="Not included yet">
          <strong>Not included yet:</strong>{' '}
          {(pendingReview?.invoice_count ?? 0) > 0 && <><Link className="inline-link" href="/invoices?status=review">{pendingReview!.invoice_count} invoice{pendingReview!.invoice_count === 1 ? '' : 's'} waiting for review</Link> ({formatMoney(pendingReview!.amount)} as read). </>}
          {(undated?.invoice_count ?? 0) > 0 && <><Link className="inline-link" href="/invoices?month=undated">{undated!.invoice_count} approved without a date</Link> ({formatMoney(undated!.amount)}). </>}
          {(failed?.invoice_count ?? 0) > 0 && <><Link className="inline-link" href="/invoices?status=problems">{failed!.invoice_count} couldn’t be read</Link>. </>}
        </section>
      )}

      {withData.length === 0 ? (
        <section className="empty-panel">
          <h2 className="h4">No approved invoices in the last 12 months</h2>
          <p className="muted">Spending appears here once invoices are reviewed and approved. Nothing is estimated.</p>
          <p><Link className="btn" href="/invoices/new">Upload invoices</Link></p>
        </section>
      ) : (
        <>
          <section aria-labelledby="monthly-h" className="chart-card">
            <h2 id="monthly-h" className="h4">Spending by month</h2>
            <div className="colchart" role="list">
              {totals.map((t) => (
                <Link key={t.month} role="listitem" href={`/spending?month=${t.month}`} scroll={false}
                  className={`col${t.month === selected ? ' selected' : ''}${t.count === 0 ? ' empty' : ''}`}
                  aria-label={`${monthLabel(t.month)}: ${formatMoney(t.amount)} from ${t.count} invoice${t.count === 1 ? '' : 's'}`}>
                  <span className="tip" aria-hidden="true">{monthLabel(t.month)}<br /><strong>{formatMoney(t.amount)}</strong><br />{t.count} invoice{t.count === 1 ? '' : 's'}</span>
                  <span className="bar-area"><span className="bar" style={{ height: `${share(t.amount, maxTotal)}%` }} /></span>
                  <span className="col-label">{monthLabel(t.month, 'short')}</span>
                </Link>
              ))}
            </div>
            <details className="table-toggle">
              <summary>Show as table</summary>
              <table className="table compact">
                <thead><tr><th scope="col">Month</th><th scope="col" className="num">Invoices</th><th scope="col" className="num">Spent</th></tr></thead>
                <tbody>{totals.slice().reverse().map((t) => (
                  <tr key={t.month}><td>{monthLabel(t.month)}</td><td className="num tnum">{t.count}</td><td className="num tnum">{formatMoney(t.amount)}</td></tr>
                ))}</tbody>
              </table>
            </details>
          </section>

          <section aria-labelledby="month-h">
            <div className="section-row">
              <h2 id="month-h" className="h4">{monthLabel(selected)}</h2>
              <span className="tnum"><strong>{formatMoney(sel.amount)}</strong> <span className="muted">· {sel.count} invoice{sel.count === 1 ? '' : 's'}</span></span>
            </div>
            {sel.count === 0 ? <p className="muted">No approved invoices dated in this month.</p> : (
              <div className="two-up">
                <div className="chart-card">
                  <h3 className="label-head">By category</h3>
                  <ul className="hbars">
                    {categories.map((c) => (
                      <li key={c.key} title={`${c.label}: ${formatMoney(c.amount)}`}>
                        <span className="hb-label">{c.label}</span>
                        <span className="hb-track"><span className="hb-bar" style={{ width: `${share(c.amount, maxCat)}%` }} /></span>
                        <span className="hb-value tnum">{formatMoney(c.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="chart-card">
                  <h3 className="label-head">By supplier</h3>
                  <ul className="hbars">
                    {suppliers.map((s) => (
                      <li key={s.key} title={`${s.label}: ${formatMoney(s.amount)} from ${s.count} invoice${s.count === 1 ? '' : 's'}`}>
                        <span className="hb-label">{s.label}</span>
                        <span className="hb-track"><span className="hb-bar" style={{ width: `${share(s.amount, maxSup)}%` }} /></span>
                        <span className="hb-value tnum">{formatMoney(s.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      <section className="empty-panel subtle">
        <h2 className="h4">Turning this into a P&amp;L</h2>
        <p className="muted">This page is your purchasing (cost of goods) side. Once you import sales from your POS, MiseView will show food and beverage cost as a percentage of sales for each month. Labor and other expenses aren’t tracked yet.</p>
      </section>
    </div>
  );
}

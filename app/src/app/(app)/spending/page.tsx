import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { Decimal, parseAmount } from '@/core/decimal';
import { formatDate, formatMoney, formatPct } from '@/core/format';
import { categoryLabel, countsInFoodCost } from '@/core/categories';
import { splitStockOut } from '@/core/stockout';
import { fetchAll } from '@/lib/supabase/paging';
import { localToday } from '@/lib/pnl/freeze';
import { toDatePeriods, toDateResult, withEstimates } from '@/core/periods';
import { TrendChart, type TrendPoint } from './TrendChart';
import { OpenedOnForm } from './OpenedOnForm';

export const metadata: Metadata = { title: 'Spending & food cost' };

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
  // Sales are visible to owners and managers only (chefs see purchasing).
  const salesVisible = ws.org.role === 'owner' || ws.org.role === 'manager';
  const [{ data: raw, error }, { data: exclusions }, { data: salesRaw }, { data: org }, stockOut, { data: firstInv }, { data: firstSold }] = await Promise.all([
    supabase.rpc('spending_by_month', { p_org: ws.org.id, p_from: from, p_to: to }),
    supabase.rpc('spending_exclusions', { p_org: ws.org.id }),
    salesVisible ? supabase.rpc('sales_by_month', { p_org: ws.org.id, p_from: from, p_to: to }) : Promise.resolve({ data: [] as { month: string; food_sales: string; alcohol_sales: string; not_sales: string; line_count: number }[] }),
    supabase.from('organizations').select('target_food_cost_pct, week_starts_on, timezone, opened_on').eq('id', ws.org.id).single(),
    fetchAll((a, b) => supabase.rpc('stock_out_valued', { p_org: ws.org.id, p_from: from, p_to: to }).range(a, b)),
    // Where the real data starts: earlier days of a period are estimated (labeled) from the average since then.
    supabase.from('invoices').select('invoice_date').eq('org_id', ws.org.id).eq('status', 'approved').not('invoice_date', 'is', null).order('invoice_date').limit(1).maybeSingle(),
    salesVisible ? supabase.from('sales_lines').select('sale_date').eq('org_id', ws.org.id).order('sale_date').limit(1).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (error) throw new Error('Could not load spending.');
  const rows = (raw ?? []) as Row[];

  // Week, month, year to date and all time (through today in the restaurant's time zone), same rules as the monthly table.
  const today = localToday(org?.timezone);
  const openedOn = org?.opened_on && org.opened_on <= today ? org.opened_on : null;
  const firstInvoice = firstInv?.invoice_date && firstInv.invoice_date <= today ? firstInv.invoice_date : null;
  const firstSale = firstSold?.sale_date && firstSold.sale_date <= today ? firstSold.sale_date : null;
  const starts = [openedOn, firstInvoice, firstSale].filter((d): d is string => !!d).sort();
  const periods = toDatePeriods(today, org?.week_starts_on ?? 1, starts[0] ?? null);
  const actual = await Promise.all(periods.map(async (p) => {
    const [{ data: spend, error: spendErr }, { data: sold }, out] = await Promise.all([
      supabase.rpc('spending_by_month', { p_org: ws.org.id, p_from: p.from, p_to: p.to }),
      salesVisible ? supabase.rpc('sales_by_month', { p_org: ws.org.id, p_from: p.from, p_to: p.to }) : Promise.resolve({ data: [] as { food_sales: string; line_count: number }[] }),
      fetchAll((a, b) => supabase.rpc('stock_out_valued', { p_org: ws.org.id, p_from: p.from, p_to: p.to }).range(a, b)),
    ]);
    if (spendErr) throw new Error('Could not load spending.');
    const stockOutFood = splitStockOut(out.map((o) => ({ category: o.category, notFood: o.not_food, value: o.value }))).food;
    return { ...p, ...toDateResult({ categoryRows: spend ?? [], salesRows: sold ?? [], stockOutFood }) };
  }));
  // All time's real totals are the history the averages come from (everything from the first invoice/sale to today).
  const allActual = actual.find((p) => p.key === 'all')!;
  const fillCtx = { openedOn, today, firstInvoice, costHistory: allActual.foodCost, firstSale, salesHistory: allActual.sales };
  const toDate = actual.map((p) => ({ ...p, ...withEstimates(p, p, fillCtx) }));
  const shortDate = (d: string, withYear = d.slice(0, 4) !== today.slice(0, 4)) => formatDate(d, { month: 'short', day: 'numeric', year: withYear ? 'numeric' : undefined });
  // A range that crosses a year shows both years (Mar 1, 2025 – May 31, 2026).
  const range = (a: string, b: string) => {
    const both = a.slice(0, 4) !== b.slice(0, 4) || a.slice(0, 4) !== today.slice(0, 4);
    return `${shortDate(a, both)} – ${shortDate(b, both)}`;
  };
  const canEditOpened = ws.org.role === 'owner' || ws.org.role === 'manager';
  const ym = (r: Row) => r.month.slice(0, 7);

  const target = parseAmount(org?.target_food_cost_pct) ?? new Decimal(30);
  const zero = new Decimal(0);
  // Per month: everything paid to suppliers; food cost = food purchases less stock sold or moved out, at cost (same rule as the weekly P&L);
  // food sales (null when no sales were imported that month: never shown as $0).
  const totals = months.map((m) => {
    const t = rows.find((r) => ym(r) === m && r.group_kind === 'total');
    const out = splitStockOut(stockOut.filter((o) => o.out_date.slice(0, 7) === m).map((o) => ({ category: o.category, notFood: o.not_food, value: o.value }))).food;
    const foodCost = rows.filter((r) => ym(r) === m && r.group_kind === 'category' && countsInFoodCost(r.group_key)).reduce((a, r) => a.plus(parseAmount(r.amount) ?? 0), zero).minus(out);
    const sale = (salesRaw ?? []).find((x) => x.month.slice(0, 7) === m);
    const sales = sale ? parseAmount(sale.food_sales) ?? zero : null;
    const other = sale ? (parseAmount(sale.alcohol_sales) ?? zero) : null;
    // No approved invoices that month isn't $0 spent: then food cost, what's left and the % are unknown, never shown as 0.
    const known = (t?.invoice_count ?? 0) > 0;
    const left = sales && known ? sales.minus(foodCost) : null;
    const pct = sales && known && sales.greaterThan(0) ? foodCost.dividedBy(sales).times(100) : null;
    return { month: m, amount: t ? parseAmount(t.amount)! : zero, count: t?.invoice_count ?? 0, foodCost, out, sales, other, left, pct };
  });
  const hasSales = totals.some((t) => t.sales !== null);
  const hasOut = totals.some((t) => !t.out.isZero());
  const pctClass = (p: Decimal | null) => (!p ? '' : p.lessThanOrEqualTo(target) ? 'pct-good' : p.lessThanOrEqualTo(target.plus(5)) ? 'pct-warn' : 'pct-bad');
  const points: TrendPoint[] = totals.map((t) => ({
    month: t.month, label: monthLabel(t.month), short: monthLabel(t.month, 'short'),
    sales: t.sales ? Number(t.sales.toFixed(2)) : null, cost: t.count ? Number(t.foodCost.toFixed(2)) : null /* no invoices ≠ $0 spent */, left: t.left ? Number(t.left.toFixed(2)) : null,
    salesText: t.sales ? formatMoney(t.sales) : 'no sales imported', costText: t.count ? formatMoney(t.foodCost) : 'no invoices', leftText: t.left ? formatMoney(t.left) : '—',
    pctText: t.pct ? formatPct(t.pct.toFixed(1)) : '—', invoices: t.count,
  }));
  const sum = (k: 'foodCost' | 'amount') => totals.reduce((a, t) => a.plus(t[k]), zero);
  const salesSum = totals.reduce((a, t) => (t.sales ? a.plus(t.sales) : a), zero);
  // Year figures use only months with both sales and invoices (a month missing either would skew them).
  const both = totals.filter((t) => t.sales && t.count > 0);
  const salesWithCost = both.reduce((a, t) => a.plus(t.sales!), zero);
  const costWithSales = both.reduce((a, t) => a.plus(t.foodCost), zero);
  const yearPct = salesWithCost.greaterThan(0) ? costWithSales.dividedBy(salesWithCost).times(100) : null;
  const withData = totals.filter((t) => t.count > 0 || t.sales !== null);
  const selected = /^\d{4}-\d{2}$/.test(sp.month ?? '') && months.includes(sp.month!) ? sp.month! : withData.at(-1)?.month ?? months[11];
  const sel = totals.find((t) => t.month === selected)!;
  const prev = totals[totals.findIndex((t) => t.month === selected) - 1];
  const change = (now: Decimal | null, before: Decimal | null | undefined) => {
    if (!now || !before || before.isZero()) return null;
    const c = now.minus(before).dividedBy(before.abs()).times(100);
    return `${c.isNegative() ? '▼' : '▲'} ${c.abs().toFixed(1)}% vs ${monthLabel(prev!.month, 'short')}`;
  };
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
    <div className="page wide fit-page">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Purchasing</p>
          <h1 className="h3">Spending &amp; food cost</h1>
          <p className="muted small">What you paid suppliers (approved invoices, by invoice date){salesVisible ? ', next to your food sales' : ''}. Last 12 months: <strong className="tnum">{formatMoney(yearTotal)}</strong> paid to suppliers.</p>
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

      <section aria-labelledby="td-h" className="todate">
        <div className="section-row">
          <h2 id="td-h" className="h4">So far · through {formatDate(today, { month: 'short', day: 'numeric' })}</h2>
          {salesVisible && <span className="muted small">Left after food cost = food sales − food cost, before labor, rent and other costs.</span>}
        </div>
        <div className="todate-grid">{toDate.map((t) => {
          const salesFill = salesVisible ? t.salesFill : null;
          const costEst = !!t.costFill;
          const salesEst = !!salesFill;
          const est = costEst || salesEst;
          const approx = (on: boolean) => (on ? <span className="est-mark" title="Includes an estimate">≈ </span> : null);
          return (
            <div key={t.key} className={`chart-card todate-card${est ? ' is-estimated' : ''}`}>
              <h3 className="label-head">{t.label} <span className="muted small">· since {formatDate(t.from, { month: 'short', day: 'numeric', year: t.key === 'year' || t.key === 'all' ? 'numeric' : undefined })}</span>
                {est && <span className="badge badge-warn est-badge">Estimated</span>}</h3>
              <dl className="todate-list">
                {salesVisible && <><dt>Food sales</dt><dd className="tnum">{t.sales ? <>{approx(salesEst)}{formatMoney(t.sales)}</> : <span className="muted">no sales yet</span>}</dd></>}
                <dt>Food cost</dt><dd className="tnum">{t.foodCost ? <>{approx(costEst)}{formatMoney(t.foodCost)}</> : <span className="muted">no invoices yet</span>}</dd>
                {salesVisible && <><dt>Left after food cost</dt><dd className={`tnum strong ${!t.left ? '' : t.left.isNegative() ? 'neg' : 'pos'}`}>{t.left ? <>{approx(est)}{formatMoney(t.left)}</> : '—'}</dd></>}
                {salesVisible && <><dt>Food cost %</dt><dd className={`tnum ${pctClass(t.pct)}`}>{t.pct ? <>{approx(est)}{formatPct(t.pct.toFixed(1))}</> : '—'}</dd></>}
              </dl>
              {est && (
                <p className="est-note">
                  {t.costFill && <>No invoices before {shortDate(firstInvoice!)}, so {range(t.costFill.from, t.costFill.to)} is estimated at your average food cost since then ({formatMoney(t.costFill.perDay)}/day). </>}
                  {salesFill && <>No sales before {shortDate(firstSale!)}, so {range(salesFill.from, salesFill.to)} is estimated at your average food sales since then ({formatMoney(salesFill.perDay)}/day). </>}
                  Add older {[t.costFill && 'invoices', salesFill && 'sales'].filter(Boolean).join(' and ')} to replace the estimate with real numbers.
                </p>
              )}
              {!est && t.tooShort && t.key !== 'week' && t.key !== 'month' && (
                <p className="est-note">Your records start {shortDate([firstInvoice, firstSale].filter((d): d is string => !!d).sort()[0])}. Once there are 4 weeks of them, the days before are estimated from your average.</p>
              )}
              {t.key === 'all' && canEditOpened && (
                <p className="est-note muted">
                  {openedOn ? <>Opened {shortDate(openedOn)}. </> : <>Add the date you opened to include the time before your first invoice{salesVisible ? ' and sales' : ''}. </>}
                  <OpenedOnForm current={openedOn} max={today} label={openedOn ? 'Change' : 'Add opening date'} />
                </p>
              )}
            </div>
          );
        })}</div>
      </section>

      {withData.length === 0 ? (
        <section className="empty-panel">
          <h2 className="h4">No approved invoices in the last 12 months</h2>
          <p className="muted">Spending appears here once invoices are reviewed and approved. Nothing is estimated.</p>
          <p><Link className="btn" href="/invoices/new">Upload invoices</Link></p>
        </section>
      ) : (
        <>
          <dl className="kpis hero-kpis">
            <div><dt>Food sales · {monthLabel(selected, 'short')}</dt><dd>{sel.sales ? formatMoney(sel.sales) : '—'}<small>{sel.sales ? change(sel.sales, prev?.sales) ?? 'from your POS sales' : salesVisible ? 'no sales imported' : 'owners and managers see sales'}</small></dd></div>
            <div><dt>Food cost</dt><dd>{sel.count ? formatMoney(sel.foodCost) : '—'}<small>{!sel.count ? 'no approved invoices' : !sel.out.isZero() ? `after ${formatMoney(sel.out)} sold or moved out` : change(sel.foodCost, prev?.count ? prev.foodCost : null) ?? 'food purchases'}</small></dd></div>
            <div><dt>Food cost %</dt><dd className={pctClass(sel.pct)}>{sel.pct ? formatPct(sel.pct.toFixed(1)) : '—'}<small>target {formatPct(target.toFixed(1))}</small></dd></div>
            <div><dt>Left after food cost</dt><dd className={!sel.left ? '' : sel.left.isNegative() ? 'neg' : 'pos'}>{sel.left ? formatMoney(sel.left) : '—'}<small>{sel.left ? change(sel.left, prev?.left) ?? 'food sales − food cost' : sel.sales ? 'needs approved invoices' : 'needs sales'}</small></dd></div>
          </dl>

          <section aria-labelledby="trend-h" className="chart-card trend-card">
            <div className="panel-head">
              <h2 id="trend-h" className="h4">Sales and food cost, month by month</h2>
              <span className="muted small">Hover for numbers · click a month for its breakdown</span>
            </div>
            <TrendChart points={points} selected={selected} salesVisible={salesVisible && hasSales} />
            {salesVisible && !hasSales && <p className="muted small">Import sales on the <Link className="inline-link" href="/sales">Sales page</Link> (or connect your POS) to add food sales and what’s left after food cost.</p>}
          </section>

          <section aria-labelledby="table-h">
            <div className="section-row"><h2 id="table-h" className="h4">Every month</h2><span className="muted small">Food cost = food purchases from approved invoices{hasOut ? <>, less <Link className="inline-link" href="/invoices/out">stock sold or moved out</Link> at what you paid</> : ''} (not adjusted for inventory counts; the weekly P&amp;L does that).</span></div>
            <div className="table-wrap">
              <table className="table data-table">
                <thead><tr>
                  <th scope="col">Month</th>
                  {salesVisible && <th scope="col" className="num">Food sales</th>}
                  {hasOut && <th scope="col" className="num">Sold or moved out</th>}
                  <th scope="col" className="num">Food cost</th>
                  {salesVisible && <th scope="col">Food cost %</th>}
                  {salesVisible && <th scope="col" className="num">Left after food cost</th>}
                  {salesVisible && <th scope="col" className="num">Bar sales</th>}
                  <th scope="col" className="num">Paid to suppliers</th>
                  <th scope="col" className="num">Invoices</th>
                </tr></thead>
                <tbody>{totals.slice().reverse().map((t) => (
                  <tr key={t.month} className={`clickable${t.month === selected ? ' is-selected' : ''}`}>
                    <td><Link className="row-link" href={`/spending?month=${t.month}`} scroll={false}>{monthLabel(t.month)}</Link></td>
                    {salesVisible && <td className="num tnum">{t.sales ? formatMoney(t.sales) : <span className="muted small">no sales</span>}</td>}
                    {hasOut && <td className="num tnum">{t.out.isZero() ? <span className="muted">—</span> : formatMoney(t.out.negated())}</td>}
                    <td className="num tnum">{t.count ? formatMoney(t.foodCost) : <span className="muted">—</span>}</td>
                    {salesVisible && <td>{t.pct ? (
                      <span className="pct-meter"><span className={`pct-pill ${pctClass(t.pct)}`}>{formatPct(t.pct.toFixed(1))}</span>
                        <span className="pm-track" aria-hidden="true"><span className={`pm-fill ${pctClass(t.pct)}`} style={{ width: `${Math.min(100, Number(t.pct.toFixed(1)) * 2)}%` }} /><span className="pm-target" style={{ left: `${Math.min(100, Number(target.toFixed(1)) * 2)}%` }} /></span></span>
                    ) : <span className="muted">—</span>}</td>}
                    {salesVisible && <td className={`num tnum ${t.left?.isNegative() ? 'neg' : t.left ? 'pos' : ''}`}>{t.left ? formatMoney(t.left) : <span className="muted">—</span>}</td>}
                    {salesVisible && <td className="num tnum">{t.other && !t.other.isZero() ? formatMoney(t.other) : <span className="muted">—</span>}</td>}
                    <td className="num tnum">{t.count ? formatMoney(t.amount) : <span className="muted">—</span>}</td>
                    <td className="num tnum">{t.count || <span className="muted">0</span>}</td>
                  </tr>
                ))}</tbody>
                <tfoot><tr>
                  <th scope="row">12 months</th>
                  {salesVisible && <td className="num tnum">{hasSales ? formatMoney(salesSum) : '—'}</td>}
                  {hasOut && <td className="num tnum">{formatMoney(totals.reduce((a, t) => a.plus(t.out), zero).negated())}</td>}
                  <td className="num tnum">{totals.some((t) => t.count > 0) ? formatMoney(sum('foodCost')) : '—'}</td>
                  {salesVisible && <td>{yearPct ? <span className={`pct-pill ${pctClass(yearPct)}`}>{formatPct(yearPct.toFixed(1))}</span> : '—'}</td>}
                  {salesVisible && <td className="num tnum">{both.length ? formatMoney(salesWithCost.minus(costWithSales)) : '—'}</td>}
                  {salesVisible && <td className="num tnum">{formatMoney(totals.reduce((a, t) => (t.other ? a.plus(t.other) : a), zero))}</td>}
                  <td className="num tnum">{formatMoney(sum('amount'))}</td>
                  <td className="num tnum">{totals.reduce((a, t) => a + t.count, 0)}</td>
                </tr></tfoot>
              </table>
            </div>
            {salesVisible && hasSales && <p className="fine">Food cost % and what’s left for the year count only months with both sales and approved invoices. “Left after food cost” is before labor, rent and other costs.</p>}
          </section>

          <section aria-labelledby="month-h">
            <div className="section-row">
              <h2 id="month-h" className="h4">Where the money went · {monthLabel(selected)}</h2>
              <span className="tnum"><strong>{formatMoney(sel.amount)}</strong> <span className="muted">· {sel.count} invoice{sel.count === 1 ? '' : 's'}</span></span>
            </div>
            {sel.count === 0 ? <p className="muted">No approved invoices dated in this month.</p> : (
              <div className="two-up">
                <div className="chart-card">
                  <h3 className="label-head">By category</h3>
                  {!sel.out.isZero() && <p className="muted small">Food cost this month is {formatMoney(sel.out)} lower than these purchases: <Link className="inline-link" href="/invoices/out">stock sold or moved out</Link>, at what you paid.</p>}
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

    </div>
  );
}

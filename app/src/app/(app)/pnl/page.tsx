import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { getWeek, recentWeeks } from '@/lib/pnl/freeze';
import type { WeekData } from '@/lib/pnl/week';
import { Decimal, parseAmount } from '@/core/decimal';
import { formatDate, formatMoney, formatPct, formatQty, formatUnitMoney } from '@/core/format';
import { RecalcButton } from './RecalcButton';

export const metadata: Metadata = { title: 'Weekly P&L' };

/** What was bought this week but kept out of food cost, so nothing disappears silently. */
function NotFoodCost({ n, ongoingNonFood }: { n: NonNullable<WeekData['notInFoodCost']>; ongoingNonFood: string }) {
  const rows = [
    { label: 'Equipment, cleaning, packaging & other non-food', v: n.nonFood },
    { label: 'Beer, wine & spirits', v: n.alcohol },
    { label: 'Tax, delivery & fees', v: parseAmount(n.taxAndFees)!.plus(parseAmount(n.unitemized)!).toFixed() },
  ].filter((r) => !parseAmount(r.v)!.isZero());
  const ongoing = parseAmount(ongoingNonFood)!;
  if (!rows.length && ongoing.isZero()) return null;
  return (
    <div className="not-food-box">
      <h3 className="label-head">Not counted in food cost</h3>
      <ul className="plain-list">
        {rows.map((r) => <li key={r.label}>{r.label} <span className="muted">·</span> <span className="tnum">{formatMoney(r.v)}</span></li>)}
        {!ongoing.isZero() && <li>Non-food ongoing usage (e.g. gloves) <span className="muted">·</span> <span className="tnum">{formatMoney(ongoing)}</span></li>}
      </ul>
      <p className="muted small">Total billed this week: {formatMoney(n.billed)}. To change what counts, edit the item’s category on the invoice.</p>
    </div>
  );
}

const pctClass = (p: string | null, target: Decimal) => {
  const d = parseAmount(p);
  if (!d) return '';
  return d.lessThanOrEqualTo(target) ? 'pct-good' : d.lessThanOrEqualTo(target.plus(5)) ? 'pct-warn' : 'pct-bad';
};

export default async function PnlPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') redirect('/');
  const sp = await searchParams;
  const supabase = await createClient();
  const [{ data: org }, { data: locations }] = await Promise.all([
    supabase.from('organizations').select('week_starts_on, target_food_cost_pct, timezone').eq('id', ws.org.id).single(),
    supabase.from('locations').select('id, name').eq('org_id', ws.org.id).order('name'),
  ]);
  const target = parseAmount(org?.target_food_cost_pct) ?? new Decimal(30);
  const weeks = recentWeeks(12, org?.week_starts_on ?? 1, org?.timezone);
  const locationId = locations && locations.length > 1 && sp.location && locations.some((l) => l.id === sp.location) ? sp.location : null;
  const selected = sp.week && weeks.includes(sp.week) ? sp.week : weeks[0];
  const userId = ws.user.id;

  const views = [];
  for (const w of weeks) views.push({ week: w, view: await getWeek(supabase, ws.org.id, w, locationId, userId) });
  const sel = views.find((v) => v.week === selected)!.view;
  const d = sel.data;
  const href = (week: string) => `/pnl?week=${week}${locationId ? `&location=${locationId}` : ''}`;

  return (
    <div className="page wide">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Financials</p>
          <h1 className="h3">Weekly P&amp;L (food cost)</h1>
          <p className="muted small">Sales from your POS imports; food purchases from approved invoices and receipts (equipment, cleaning, packaging, alcohol, tax and fees are shown separately, not counted); theoretical cost from recipes at that week’s ingredient prices. Finished weeks are frozen so later price or recipe changes never rewrite history.</p>
        </div>
        <div className="head-actions"><Link className="btn btn-ghost" href="/sales">Import sales</Link></div>
      </header>

      {locations && locations.length > 1 && (
        <form className="month-filter" action="/pnl">
          <input type="hidden" name="week" value={selected} />
          <label className="sr-only" htmlFor="location">Location</label>
          <select id="location" name="location" defaultValue={locationId ?? ''}><option value="">All locations</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
          <button className="btn btn-sm btn-ghost" type="submit">Show</button>
        </form>
      )}

      <div className="table-wrap">
        <table className="table compact">
          <thead><tr><th scope="col">Week</th><th scope="col" className="num">Net sales</th><th scope="col" className="num">Food purchases</th><th scope="col" className="num">Actual food cost</th><th scope="col" className="num">Theoretical</th><th scope="col">Status</th></tr></thead>
          <tbody>{views.map(({ week, view }) => (
            <tr key={week} className={`clickable${week === selected ? ' selected-row' : ''}`}>
              <td><Link className="row-link" href={href(week)}>{formatDate(week, { month: 'short', day: 'numeric' })} – {formatDate(view.data.weekEnd, { month: 'short', day: 'numeric', year: 'numeric' })}</Link></td>
              <td className="num tnum">{view.data.salesRowCount ? formatMoney(view.data.netSales) : <span className="muted">No sales</span>}</td>
              <td className="num tnum">{formatMoney(view.data.purchases)}</td>
              <td className={`num tnum ${pctClass(view.data.actualPct, target)}`}>{formatPct(view.data.actualPct)}</td>
              <td className={`num tnum ${pctClass(view.data.theoreticalPct, target)}`}>{formatPct(view.data.theoreticalPct)}</td>
              <td>{view.frozen ? <span className="badge badge-neutral">Frozen{view.newerData ? ' · new data' : ''}</span> : <span className="badge badge-info">Live</span>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>

      <section aria-labelledby="week-h" className="week-detail">
        <div className="section-row">
          <h2 id="week-h" className="h4">Week of {formatDate(d.weekStart)}</h2>
          <span className="muted small">{sel.frozen ? `Frozen ${formatDate(sel.frozenAt)} · prices as of ${formatDate(d.pricesAsOf)}` : 'Live: updates as data comes in'}</span>
        </div>
        {sel.newerData && (
          <p className="notice">New sales or invoices for this week arrived after it was frozen. <RecalcButton weekStart={d.weekStart} locationId={locationId} /> to include them (prices stay as of that week).</p>
        )}
        <dl className="kpis">
          <div><dt>Net sales</dt><dd className="tnum">{formatMoney(d.netSales)}<small>{d.salesRowCount} sales rows</small></dd></div>
          <div><dt>Food purchases</dt><dd className="tnum">{formatMoney(d.purchases)}<small>{d.version === 1 ? 'invoice totals (calculated before non-food was separated)' : `from ${d.invoiceCount} approved invoice${d.invoiceCount === 1 ? '' : 's'}`}</small></dd></div>
          <div><dt>Actual food cost</dt><dd className={`tnum ${pctClass(d.actualPct, target)}`}>{formatPct(d.actualPct)}<small>purchases ÷ sales</small></dd></div>
          <div><dt>Theoretical food cost</dt><dd className={`tnum ${pctClass(d.theoreticalPct, target)}`}>{formatPct(d.theoreticalPct)}<small>{formatMoney(d.theoreticalCost)} from recipes + ongoing</small></dd></div>
        </dl>
        {!d.salesRowCount && <p className="muted">No sales imported for this week yet, so percentages can’t be calculated. <Link className="inline-link" href="/sales">Import sales</Link>.</p>}
        {(d.unmatched.length > 0 || d.incomplete.length > 0) && (
          <ul className="issue-list">
            {d.unmatched.length > 0 && <li>{d.unmatched.length} sold item{d.unmatched.length === 1 ? '' : 's'} not matched to the menu ({formatMoney(d.unmatched.reduce((a, u) => a.plus(u.netSales), new Decimal(0)))} of sales has no cost). <Link className="inline-link" href="/sales">Match them</Link>.</li>}
            {d.incomplete.length > 0 && <li>Recipe cost incomplete for: {d.incomplete.join(', ')}. Theoretical cost is understated.</li>}
          </ul>
        )}
        {d.notInFoodCost && <NotFoodCost n={d.notInFoodCost} ongoingNonFood={d.ongoingNonFoodCost ?? '0'} />}
        <p className="muted small">Actual uses the food you bought this week; theoretical is what the items you sold should have cost. A big gap can mean waste, over-portioning, theft, or stock you bought for later weeks.</p>

        {d.items.length > 0 && (
          <div className="table-wrap">
            <table className="table compact">
              <thead><tr><th scope="col">Item sold</th><th scope="col" className="num">Qty</th><th scope="col" className="num">Net sales</th><th scope="col" className="num">Cost each</th><th scope="col" className="num">Total cost</th><th scope="col" className="num">Food cost</th></tr></thead>
              <tbody>{d.items.map((it) => {
                const net = parseAmount(it.netSales);
                const tc = parseAmount(it.totalCost);
                const pct = net && tc && net.greaterThan(0) ? tc.dividedBy(net).times(100).toFixed() : null;
                return (
                  <tr key={it.menuItemId}><td>{it.name}{!it.complete && <span className="muted"> +</span>}</td><td className="num tnum">{formatQty(it.quantity)}</td><td className="num tnum">{formatMoney(it.netSales)}</td>
                    <td className="num tnum">{formatUnitMoney(it.unitCost)}</td><td className="num tnum">{formatMoney(it.totalCost)}</td><td className={`num tnum ${pctClass(pct, target)}`}>{formatPct(pct)}</td></tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
        <div className="two-up">
          <div className="chart-card">
            <h3 className="label-head">Ongoing usage (per week)</h3>
            {!d.ongoing.length ? <p className="muted small">None set. Add things like fryer oil or gloves in <Link className="inline-link" href="/setup">Setup assistant</Link>.</p> : (
              <ul className="plain-list">{d.ongoing.map((o, i) => <li key={i}>{o.ingredient}: {formatQty(o.quantity)} {o.unit} <span className="muted">· {o.cost ? formatMoney(o.cost) : 'no price yet'}{o.notFood ? ' · not food, not in food cost' : ''}</span></li>)}</ul>
            )}
          </div>
          <div className="chart-card">
            <h3 className="label-head">Billed by supplier (everything)</h3>
            {!d.purchasesBySupplier.length ? <p className="muted small">No approved invoices dated this week.</p> : (
              <ul className="plain-list">{d.purchasesBySupplier.map((p) => <li key={p.supplier}>{p.supplier} <span className="muted">· {p.invoices} invoice{p.invoices === 1 ? '' : 's'} · </span>{formatMoney(p.total)}</li>)}</ul>
            )}
          </div>
        </div>
        {sel.frozen && !sel.newerData && <p className="fine">Need to redo this week? <RecalcButton weekStart={d.weekStart} locationId={locationId} /> (uses that week’s prices and today’s recipes; logged).</p>}
      </section>
    </div>
  );
}

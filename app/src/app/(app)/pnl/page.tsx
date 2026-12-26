import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { getWeeks, recentWeeks } from "@/lib/pnl/freeze";
import type { WeekData } from '@/lib/pnl/week';
import { Decimal, parseAmount } from '@/core/decimal';
import { formatDate, formatMoney, formatPct, formatQty, formatUnitMoney } from '@/core/format';
import { RecalcButton } from './RecalcButton';
import { InventoryCountForm, RemoveCount, type CountRow } from './InventoryCounts';
import { countsForWeek, inventoryFoodCost } from '@/core/inventory';
import { addDays } from '@/core/costing';
import { autoSyncIfStale } from '@/lib/pos/auto';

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

/** Under "Food sales": what else was sold but isn't part of food cost (weeks frozen before this change show all sales). */
function salesNote(d: WeekData): string {
  if (d.foodSales === undefined) return `all sales (${d.salesRowCount} row${d.salesRowCount === 1 ? "" : "s"})`;
  const parts = [
    parseAmount(d.alcoholSales)?.greaterThan(0) ? `+ ${formatMoney(d.alcoholSales)} bar` : null,
    parseAmount(d.notSales)?.greaterThan(0) ? `${formatMoney(d.notSales)} gift cards/other not counted` : null,
    parseAmount(d.eventSales)?.greaterThan(0) ? `includes ${formatMoney(d.eventSales)} from event invoices` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : `${d.salesRowCount} sales row${d.salesRowCount === 1 ? "" : "s"}`;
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
  await autoSyncIfStale(ws.org.id);
  const [{ data: org }, { data: locations }] = await Promise.all([
    supabase.from('organizations').select('week_starts_on, target_food_cost_pct, timezone').eq('id', ws.org.id).single(),
    supabase.from('locations').select('id, name, active').eq('org_id', ws.org.id).order('name'),
  ]);
  const target = parseAmount(org?.target_food_cost_pct) ?? new Decimal(30);
  const weeks = recentWeeks(12, org?.week_starts_on ?? 1, org?.timezone);
  const locationId = locations && locations.length > 1 && sp.location && locations.some((l) => l.id === sp.location) ? sp.location : null;
  const selected = sp.week && weeks.includes(sp.week) ? sp.week : weeks[0];
  const userId = ws.user.id;

  const views = await getWeeks(supabase, ws.org.id, weeks, locationId, userId);
  const sel = views.find((v) => v.week === selected)!.view;
  const d = sel.data;
  // Inventory counts in this 12-week window (a count can open or close a week, so one day either side).
  const { data: countRows } = await supabase.from('inventory_counts').select('id, location_id, count_date, food_value, note')
    .eq('org_id', ws.org.id).gte('count_date', addDays(weeks[weeks.length - 1], -1)).lte('count_date', addDays(weeks[0], 7))
    .order('count_date', { ascending: false }).limit(1000);
  const activeLocs = (locations ?? []).filter((l) => l.active);
  const countLocs = locationId ? [locationId] : activeLocs.map((l) => l.id);
  const counts = (countRows ?? []).map((c) => ({ locationId: c.location_id, date: c.count_date, value: parseAmount(c.food_value)! }));
  const inv = countsForWeek(counts, d.weekStart, countLocs);
  const invCost = inventoryFoodCost({ ...inv, purchases: parseAmount(d.purchases)!, foodSales: parseAmount(d.foodSales ?? d.netSales)! });
  const locName = new Map((locations ?? []).map((l) => [l.id, l.name]));
  const weekCountRows: CountRow[] = (countRows ?? [])
    .filter((c) => (!locationId || c.location_id === locationId) && c.count_date >= addDays(d.weekStart, -1) && c.count_date <= addDays(d.weekEnd, 1))
    .map((c) => ({ id: c.id, location: locName.get(c.location_id) ?? '', date: c.count_date, dateText: formatDate(c.count_date, { weekday: 'short', month: 'short', day: 'numeric' }), valueText: formatMoney(c.food_value), note: c.note }));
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
          <thead><tr><th scope="col">Week</th><th scope="col" className="num">Food sales</th><th scope="col" className="num">Food purchases</th><th scope="col" className="num">Actual food cost</th><th scope="col" className="num">Theoretical</th><th scope="col">Status</th></tr></thead>
          <tbody>{views.map(({ week, view }) => (
            <tr key={week} className={`clickable${week === selected ? ' selected-row' : ''}`}>
              <td><Link className="row-link" href={href(week)}>{formatDate(week, { month: 'short', day: 'numeric' })} – {formatDate(view.data.weekEnd, { month: 'short', day: 'numeric', year: 'numeric' })}</Link></td>
              <td className="num tnum">{view.data.salesRowCount ? formatMoney(view.data.foodSales ?? view.data.netSales) : <span className="muted">No sales</span>}</td>
              <td className="num tnum">{view.data.invoiceCount === 0 ? <span className="muted">No invoices</span> : formatMoney(view.data.purchases)}</td>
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
          <p className="notice">New sales, invoices, event invoices or stock going out for this week changed after it was frozen.<RecalcButton weekStart={d.weekStart} locationId={locationId} /> to include them (prices stay as of that week).</p>
        )}
        <dl className="kpis">
          <div><dt>Food sales</dt><dd className="tnum">{formatMoney(d.foodSales ?? d.netSales)}<small>{salesNote(d)}</small></dd></div>
          <div><dt>Food purchases</dt><dd className="tnum">{formatMoney(d.purchases)}<small>{d.version === 1 ? 'invoice totals (calculated before non-food was separated)' : `from ${d.invoiceCount} approved invoice${d.invoiceCount === 1 ? '' : 's'}`}{d.stockOut && !parseAmount(d.stockOut.food)!.isZero() && <>, less <Link className="inline-link" href="/invoices/out">{formatMoney(d.stockOut.food)} sold or moved out</Link></>}</small></dd></div>
          <div><dt>Actual food cost</dt><dd className={`tnum ${pctClass(d.actualPct, target)}`}>{formatPct(d.actualPct)}<small>food purchases ÷ food sales</small></dd></div>
          <div><dt>Theoretical food cost</dt><dd className={`tnum ${pctClass(d.theoreticalPct, target)}`}>{formatPct(d.theoreticalPct)}<small>{formatMoney(d.theoreticalCost)} from recipes + ongoing</small></dd></div>
        </dl>
        {!d.salesRowCount && <p className="muted">No sales imported for this week yet, so percentages can’t be calculated. <Link className="inline-link" href="/sales">Import sales</Link>.</p>}
        {(d.unmatched.length > 0 || d.incomplete.length > 0 || (d.stockOut?.unpriced ?? 0) > 0) && (
          <ul className="issue-list">
            {d.unmatched.length > 0 && <li>{d.unmatched.length} sold item{d.unmatched.length === 1 ? '' : 's'} not matched to the menu ({formatMoney(d.unmatched.reduce((a, u) => a.plus(u.netSales), new Decimal(0)))} of sales has no cost). <Link className="inline-link" href="/sales">Match them</Link>.</li>}
            {d.incomplete.length > 0 && <li>Recipe cost incomplete for: {d.incomplete.join(', ')}. Theoretical cost is understated.</li>}
            {(d.stockOut?.unpriced ?? 0) > 0 && <li><Link className="inline-link" href="/invoices/out">{d.stockOut!.unpriced} stock-out entr{d.stockOut!.unpriced === 1 ? 'y has' : 'ies have'} no price yet</Link> (no approved invoice for that item), so {d.stockOut!.unpriced === 1 ? 'it isn’t' : 'they aren’t'} taken off food purchases.</li>}
          </ul>
        )}
        {d.notInFoodCost && <NotFoodCost n={d.notInFoodCost} ongoingNonFood={d.ongoingNonFoodCost ?? '0'} />}

        <div className="chart-card" aria-labelledby="inv-h">
          <h3 id="inv-h" className="label-head">Food cost with inventory counts</h3>
          {invCost.ok ? (
            <>
              <p className="tnum"><strong className={pctClass(invCost.pct?.toFixed() ?? null, target)}>{formatPct(invCost.pct?.toFixed() ?? null)}</strong>
                <span className="muted small"> · {formatMoney(invCost.opening)} on hand at the start + {formatMoney(d.purchases)} bought − {formatMoney(invCost.closing)} on hand at the end = {formatMoney(invCost.used)} used</span></p>
              {invCost.flags.includes('negative_use') && <p className="notice">This adds up to using less than nothing. A count may be wrong, or an invoice may be dated in a different week.</p>}
              {invCost.flags.includes('big_swing') && !invCost.flags.includes('negative_use') && <p className="notice">Food on hand more than doubled or halved this week. Worth checking the counts for a typo.</p>}
            </>
          ) : (
            <p className="muted small">Buying a lot one week and little the next makes purchases-only food cost jump around. Enter the value of food on hand
              {' '}at the start and end of the week (e.g. Sunday night) and MiseView shows what was really used.
              {inv.missing.length > 0 && <> Still needed: {inv.missing.map((m) => `${m.which} count${countLocs.length > 1 ? ` for ${locName.get(m.locationId) ?? 'a location'}` : ''}`).join(', ')}.</>}</p>
          )}
          {weekCountRows.length > 0 && (
            <ul className="plain-list small">{weekCountRows.map((c) => (
              <li key={c.id}>{c.dateText}{countLocs.length > 1 || activeLocs.length > 1 ? ` · ${c.location}` : ''}: <span className="tnum">{c.valueText}</span>{c.note ? <span className="muted"> · {c.note}</span> : null} <RemoveCount id={c.id} /></li>
            ))}</ul>
          )}
          <InventoryCountForm locations={locationId ? activeLocs.filter((l) => l.id === locationId) : activeLocs} defaultDate={d.weekEnd} />
          <p className="muted small">Count the night before the week starts (or that morning) and on its last night. One count can close one week and open the next.</p>
        </div>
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

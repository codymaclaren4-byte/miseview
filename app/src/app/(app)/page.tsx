import type { Metadata } from 'next';
import Link from 'next/link';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { fetchAllData } from '@/lib/supabase/paging';
import { loadCosting, today } from '@/lib/costing/context';
import { getWeek, recentWeeks } from '@/lib/pnl/freeze';
import { addDays, costMenuItem, type RecipeCost } from '@/core/costing';
import { Decimal, parseAmount } from '@/core/decimal';
import { ingredientPrices } from '@/core/display';
import { formatDate, formatMoney, formatPct } from '@/core/format';
import type { Dimension } from '@/core/units';
import { autoSyncIfStale } from '@/lib/pos/auto';
import { getRecap } from '@/lib/recap/load';
import { InstallHint } from '@/components/InstallHint';

export const metadata: Metadata = { title: 'Overview' };

const pctClass = (p: Decimal | null, target: Decimal) => (!p ? '' : p.lessThanOrEqualTo(target) ? 'pct-good' : p.lessThanOrEqualTo(target.plus(5)) ? 'pct-warn' : 'pct-bad');

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  const sp = await searchParams;
  const isManager = ws.org.role === 'owner' || ws.org.role === 'manager';
  const canPurchase = ws.org.role !== 'employee';
  const supabase = await createClient();
  await autoSyncIfStale(ws.org.id);

  if (!canPurchase) {
    return (
      <div className="page">
        <header className="page-head"><p className="eyebrow">Overview</p><h1 className="h3">{ws.org.name}</h1></header>
        <p className="muted">You’re a team member of {ws.org.name}. Costs, invoices and financials are visible to owners, managers and chefs.</p>
      </div>
    );
  }

  const monthAgo = addDays(today(), -30);
  // Menu items on the menu that can't be costed yet (e.g. added automatically from the POS): no parts or no price.
  // Started now so it runs alongside the other lookups (never one more wait).
  const needDetailsQ = supabase.from('menu_items').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('active', true).or('recipe_id.is.null,price.is.null');
  const [{ data: org }, { count: invoiceCount }, { count: reviewCount }, { count: unmatched }, { count: recipeCount }, { count: menuCount },
    { count: salesCount }, costing, { data: changes }, { data: ings }] = await Promise.all([
    supabase.from('organizations').select('week_starts_on, target_food_cost_pct, timezone').eq('id', ws.org.id).single(),
    supabase.from('invoices').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).neq('status', 'uploading'),
    supabase.from('invoices').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('status', 'needs_review'),
    supabase.from('invoice_lines').select('id, invoices!inner(status)', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('kind', 'product').neq('category', 'equipment').is('ingredient_id', null).in('invoices.status', ['needs_review', 'approved']),
    supabase.from('recipes').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('is_plate', false),
    supabase.from('menu_items').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id),
    isManager ? supabase.from('sales_imports').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id) : Promise.resolve({ count: 0 }),
    loadCosting(supabase, ws.org.id, today()),
    supabase.rpc('price_changes_since', { p_org: ws.org.id, p_since: monthAgo }),
    fetchAllData((a, b) => supabase.from('ingredients').select('id, name, dimension').eq('org_id', ws.org.id).order('id').range(a, b)),
  ]);
  const target = parseAmount(org?.target_food_cost_pct) ?? new Decimal(30);
  const { count: needDetails } = await needDetailsQ;

  // Last finished week (owners/managers)
  const lastWeek = isManager ? recentWeeks(2, org?.week_starts_on ?? 1, org?.timezone)[1] : null;
  const week = lastWeek ? await getWeek(supabase, ws.org.id, lastWeek, null, ws.user.id) : null;
  // Weekly recap for the same week (the Monday email says the same): biggest money leaks, each with one thing to do.
  const recap = lastWeek && week && week.data.salesRowCount > 0 ? await getRecap(supabase, ws.org.id, lastWeek, ws.user.id) : null;

  // Menu items over target at today's prices
  const memo = new Map<string, RecipeCost>();
  const overTarget = [...costing.menu.values()].map((m) => ({ m, c: costMenuItem(m, costing.ctx, memo) }))
    .filter((x) => x.c.foodCostPct && x.c.foodCostPct.greaterThan(target)).sort((a, b) => b.c.foodCostPct!.comparedTo(a.c.foodCostPct!)).slice(0, 5);

  // Biggest increases: latest purchase vs the one before it, for purchases in the last 30 days.
  const ingMap = new Map((ings ?? []).map((i) => [i.id, i]));
  const increases = (changes ?? []).flatMap((p) => {
    const a = parseAmount(p.previous); const b = parseAmount(p.latest); const ing = ingMap.get(p.ingredient_id);
    if (!a || !b || !ing || !a.greaterThan(0) || !b.greaterThan(a)) return [];
    return [{ name: ing.name, change: b.minus(a).dividedBy(a).times(100), now: ingredientPrices(b, ing.dimension as Dimension)[0]?.text, date: p.latest_date }];
  }).sort((x, y) => y.change.comparedTo(x.change)).slice(0, 5);

  const steps = [
    { done: (invoiceCount ?? 0) > 0, text: 'Upload supplier invoices', href: '/invoices/new', detail: invoiceCount ? `${invoiceCount} uploaded` : 'Photo or PDF' },
    { done: (invoiceCount ?? 0) > 0 && (unmatched ?? 0) === 0, text: 'Match purchases to ingredients', href: '/ingredients/match', detail: unmatched ? `${unmatched} to match` : '' },
    { done: (recipeCount ?? 0) > 0, text: 'Add or import your recipes', href: '/recipes', detail: recipeCount ? `${recipeCount} recipes` : 'Type in or import photos/PDFs' },
    { done: (menuCount ?? 0) > 0, text: 'Add menu items with prices', href: '/menu', detail: menuCount ? `${menuCount} items` : '' },
    ...(isManager ? [{ done: (salesCount ?? 0) > 0, text: 'Import sales from your POS', href: '/sales', detail: salesCount ? `${salesCount} imports` : 'CSV export' }] : []),
  ];
  const allDone = steps.every((s) => s.done);

  return (
    <div className="page wide">
      {sp.notice === 'password-updated' && <p className="notice ok">Your password has been updated.</p>}
      <InstallHint />
      <header className="page-head row">
        <div><p className="eyebrow">Overview</p><h1 className="h3">{ws.org.name}</h1></div>
        <Link className="btn btn-ghost" href="/setup">Setup assistant</Link>
      </header>

      {!allDone && (
        <section className="empty-panel" aria-labelledby="gs-h">
          <h2 id="gs-h" className="h4">Getting started</h2>
          <p className="muted">Numbers appear as your data comes in. Anything MiseView estimates is clearly marked as an estimate.</p>
          <ol className="steps">{steps.map((s) => (
            <li key={s.text} className={s.done ? 'done' : ''}><strong><Link className="inline-link" href={s.href}>{s.text}</Link></strong><span>{s.done ? (s.detail || 'Done') : s.detail}</span></li>
          ))}</ol>
        </section>
      )}

      {week && week.data.salesRowCount > 0 && (
        <section aria-labelledby="lw-h">
          <div className="section-row">
            <h2 id="lw-h" className="h4">Last week · {formatDate(week.data.weekStart, { month: 'short', day: 'numeric' })} – {formatDate(week.data.weekEnd, { month: 'short', day: 'numeric' })}</h2>
            <Link className="inline-link small" href={`/pnl?week=${week.data.weekStart}`}>Weekly P&amp;L</Link>
          </div>
          <dl className="kpis">
            <div><dt>Food sales</dt><dd className="tnum">{formatMoney(week.data.foodSales ?? week.data.netSales)}</dd></div>
            <div><dt>Food purchases</dt><dd className="tnum">{week.data.invoiceCount === 0 ? <>—<small>no invoices approved for this week</small></> : formatMoney(week.data.purchases)}</dd></div>
            <div><dt>Actual food cost</dt><dd className={`tnum ${pctClass(parseAmount(week.data.actualPct), target)}`}>{formatPct(week.data.actualPct)}</dd></div>
            <div><dt>Theoretical</dt><dd className={`tnum ${pctClass(parseAmount(week.data.theoreticalPct), target)}`}>{formatPct(week.data.theoreticalPct)}<small>target {formatPct(target)}</small></dd></div>
          </dl>
        </section>
      )}
      {recap?.hasSales && (
        <section className="chart-card recap-card" aria-labelledby="rc-h">
          <div className="section-row">
            <h2 id="rc-h" className="h4">Your weekly recap</h2>
            <span className="muted small">Emailed to owners and managers every Monday · <Link className="inline-link" href="/account#recap-email">Email settings</Link></span>
          </div>
          <p>{recap.headline}</p>
          {recap.items.length > 0 && (
            <ol className="recap-list">{recap.items.map((it) => (
              <li key={it.title}>
                <span className="recap-amt tnum">{formatMoney(it.weekly, 'USD', 0)}<small>a week</small></span>
                <div><Link className="inline-link" href={it.href}><strong>{it.title}</strong></Link><p className="muted small">{it.detail}</p></div>
              </li>
            ))}</ol>
          )}
          {recap.savings.length > 0 && (
            <p className="small"><strong>Good news:</strong> {recap.savings.map((x) => `${x.title} (saved about ${formatMoney(x.weekly, 'USD', 0)} last week)`).join('; ')}.</p>
          )}
          {recap.notes.map((n) => <p key={n} className="muted small">{n}</p>)}
        </section>
      )}
      {isManager && week && week.data.salesRowCount === 0 && (salesCount ?? 0) > 0 && (
        <p className="muted">No sales imported for last week yet. <Link className="inline-link" href="/sales">Import sales</Link> to see last week’s food cost.</p>
      )}

      <div className="two-up">
        <section className="chart-card" aria-labelledby="att-h">
          <h2 id="att-h" className="label-head">Needs attention</h2>
          <ul className="plain-list">
            {(reviewCount ?? 0) > 0 && <li><Link className="inline-link" href="/invoices?status=review">{reviewCount} invoice{reviewCount === 1 ? '' : 's'} to review</Link></li>}
            {(unmatched ?? 0) > 0 && <li><Link className="inline-link" href="/ingredients/match">{unmatched} purchased item{unmatched === 1 ? '' : 's'} to match</Link></li>}
            {(needDetails ?? 0) > 0 && <li><Link className="inline-link" href="/menu">{needDetails} menu item{needDetails === 1 ? ' needs' : 's need'} details</Link> <span className="muted small">(what goes in it or a price)</span></li>}
            {overTarget.map(({ m, c }) => <li key={m.id}><Link className="inline-link" href="/menu">{m.name}</Link> at <span className="pct-bad tnum">{formatPct(c.foodCostPct)}</span> food cost{!c.complete ? ' (incomplete)' : ''}</li>)}
            {!reviewCount && !unmatched && !needDetails && !overTarget.length && <li className="muted">Nothing right now.</li>}
          </ul>
        </section>
        <section className="chart-card" aria-labelledby="pi-h">
          <h2 id="pi-h" className="label-head">Price increases (purchases in the last 30 days)</h2>
          {!increases.length ? <p className="muted small">No increases found in approved invoices.</p> : (
            <ul className="plain-list">{increases.map((x) => <li key={x.name}>{x.name} <span className="pct-bad tnum">+{x.change.toFixed(1)}%</span> <span className="muted small">· now {x.now} · {formatDate(x.date)}</span></li>)}</ul>
          )}
        </section>
      </div>
    </div>
  );
}

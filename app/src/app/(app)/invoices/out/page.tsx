import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { fetchAll } from '@/lib/supabase/paging';
import { localToday } from '@/lib/pnl/freeze';
import { addDays } from '@/core/costing';
import { Decimal, parseAmount } from '@/core/decimal';
import { formatDate, formatMoney, formatQty } from '@/core/format';
import { basePerPack, describeBase, packLabel, splitStockOut, STOCK_OUT_REASONS, type StockOutReason } from '@/core/stockout';
import type { Dimension } from '@/core/units';
import { RemoveOut, StockOutForm, type OutIngredient } from './StockOutForm';

export const metadata: Metadata = { title: 'Sold or moved out' };

const UNIT_WORD: Record<string, string> = { ea: 'each', 'fl oz': 'fl oz', gal: 'gal', qt: 'qt', l: 'litres' };

export default async function StockOutPage() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const supabase = await createClient();
  const { data: org } = await supabase.from('organizations').select('timezone').eq('id', ws.org.id).single();
  const today = localToday(org?.timezone);

  const [entries, ings, prices, { data: locs }] = await Promise.all([
    fetchAll((a, b) => supabase.rpc('stock_out_valued', { p_org: ws.org.id, p_from: addDays(today, -180), p_to: addDays(today, 90) }).range(a, b)),
    fetchAll((a, b) => supabase.from('ingredients').select('id, name, dimension').eq('org_id', ws.org.id).eq('archived', false).order('name').order('id').range(a, b)),
    fetchAll((a, b) => supabase.rpc('ingredient_prices_as_of', { p_org: ws.org.id, p_date: today }).order('ingredient_id').range(a, b)),
    supabase.from('locations').select('id, name').eq('org_id', ws.org.id).eq('active', true).order('name'),
  ]);

  // What one pack of each item held on its latest invoice (offered as "cases/packs" in the form).
  const priceBy = new Map(prices.map((p) => [p.ingredient_id, p]));
  const invoiceIds = [...new Set(prices.map((p) => p.invoice_id))];
  const lines: { ingredient_id: string | null; invoice_id: string; position: number; unit_price: string | null; cost_per_base: string | null; pack_text: string | null; quantity_unit: string | null }[] = [];
  for (let i = 0; i < invoiceIds.length; i += 100) {
    const chunk = invoiceIds.slice(i, i + 100);
    lines.push(...await fetchAll((a, b) => supabase.from('invoice_lines').select('ingredient_id, invoice_id, position, unit_price::text, cost_per_base::text, pack_text, quantity_unit')
      .in('invoice_id', chunk).eq('kind', 'product').not('ingredient_id', 'is', null).not('cost_per_base', 'is', null).order('id').range(a, b)));
  }
  const packFor = (ingId: string, dim: Dimension): string | null => {
    const p = priceBy.get(ingId);
    if (!p) return null;
    const line = lines.filter((l) => l.invoice_id === p.invoice_id && l.ingredient_id === ingId).sort((x, y) => y.position - x.position)[0];
    const per = line ? basePerPack(line.unit_price, line.cost_per_base) : null;
    if (!line || !per) return null;
    const label = packLabel(line), size = describeBase(per, dim);
    return label === size || label.toLowerCase() === size.toLowerCase() ? size : `${label} = ${size}`;
  };
  const ingredients: OutIngredient[] = ings.map((i) => ({ id: i.id, name: i.name, dimension: i.dimension as OutIngredient['dimension'], hasPrice: priceBy.has(i.id), pack: packFor(i.id, i.dimension as Dimension) }));

  const upcoming = entries.filter((e) => e.out_date > today);
  const past = entries.filter((e) => e.out_date <= today).reverse();
  const last4 = splitStockOut(entries.filter((e) => e.out_date > addDays(today, -28) && e.out_date <= today).map((e) => ({ category: e.category, notFood: e.not_food, value: e.value })));
  const received4 = entries.filter((e) => e.out_date > addDays(today, -28) && e.out_date <= today).reduce((a, e) => a.plus(parseAmount(e.received) ?? 0), new Decimal(0));
  const locName = new Map((locs ?? []).map((l) => [l.id, l.name]));

  const amount = (e: (typeof entries)[number]) => e.unit === 'pack'
    ? `${formatQty(e.quantity)} × ${e.pack_text ?? 'pack'}`
    : `${formatQty(e.quantity)} ${UNIT_WORD[e.unit] ?? e.unit}`;
  const table = (rows: typeof entries, caption: string) => (
    <div className="table-wrap">
      <table className="table data-table">
        <caption className="sr-only">{caption}</caption>
        <thead><tr>
          <th scope="col">Date</th><th scope="col">Item</th><th scope="col">Amount</th><th scope="col" className="num">Taken off food cost</th>
          <th scope="col">To / why</th><th scope="col" className="num">They paid</th><th scope="col"><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>{rows.map((e) => (
          <tr key={e.id}>
            <td>{formatDate(e.out_date)}</td>
            <td><Link className="inline-link" href={`/ingredients/${e.ingredient_id}`}>{e.ingredient_name}</Link>{(locs?.length ?? 0) > 1 && <div className="muted small">{locName.get(e.location_id) ?? 'Closed location'}</div>}</td>
            <td>{amount(e)}</td>
            <td className="num tnum">{e.value ? <>{formatMoney(e.value)}<div className="muted small">{e.value_source === 'entered' ? 'as you entered' : `price from ${formatDate(e.price_date, { month: 'short', day: 'numeric' })}`}</div></> : <span className="pct-warn small">No price yet</span>}</td>
            <td>{STOCK_OUT_REASONS[e.reason as StockOutReason] ?? e.reason}{e.note && <div className="muted small">{e.note}</div>}</td>
            <td className="num tnum">{e.received ? formatMoney(e.received) : <span className="muted">—</span>}</td>
            <td><RemoveOut id={e.id} /></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );

  return (
    <div className="page wide out-page">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Purchasing</p>
          <h1 className="h3">Sold or moved out</h1>
          <p className="muted small">Product you bought but didn’t use in your own dishes: cases sold to a food truck, stock sent to another kitchen. It’s taken out of food purchases at what you paid, so your food cost isn’t skewed.</p>
        </div>
        <Link className="btn btn-ghost" href="/invoices">Invoices</Link>
      </header>

      {(locs?.length ?? 0) === 0 ? <p className="notice">Open a location first (Locations), then record stock going out.</p>
        : !ingredients.length ? <p className="notice">Add ingredients (or approve an invoice) first: stock going out is recorded against the items you buy.</p>
          : <StockOutForm ingredients={ingredients} locations={locs ?? []} today={today} />}

      {entries.length > 0 && (
        <dl className="kpis">
          <div><dt>Taken off food cost · last 4 weeks</dt><dd className="tnum">{formatMoney(last4.food)}<small>at what you paid</small></dd></div>
          {!last4.alcohol.isZero() && <div><dt>Bar items out</dt><dd className="tnum">{formatMoney(last4.alcohol)}<small>off beer, wine &amp; spirits</small></dd></div>}
          <div><dt>They paid you · last 4 weeks</dt><dd className="tnum">{formatMoney(received4)}<small>not counted as food sales</small></dd></div>
          {last4.unpriced > 0 && <div><dt>No price yet</dt><dd className="tnum pct-warn">{last4.unpriced}<small>not taken off until priced</small></dd></div>}
        </dl>
      )}

      {upcoming.length > 0 && (
        <section aria-labelledby="out-up-h">
          <h2 id="out-up-h" className="h4">Coming up</h2>
          <p className="muted small">Repeating entries for the next weeks. Remove any week that doesn’t happen.</p>
          {table(upcoming, 'Upcoming stock going out')}
        </section>
      )}
      <section aria-labelledby="out-past-h">
        <h2 id="out-past-h" className="h4">Recorded · last 6 months</h2>
        {past.length ? table(past, 'Stock that went out') : <p className="muted">Nothing recorded yet.</p>}
      </section>
    </div>
  );
}

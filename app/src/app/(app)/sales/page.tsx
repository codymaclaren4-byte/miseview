import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { fetchAll } from '@/lib/supabase/paging';
import { formatDate, formatMoney, formatQty } from '@/core/format';
import { Decimal, parseAmount } from '@/core/decimal';
import { SalesImporter } from './SalesImporter';
import { ItemMapper, DeleteImport, UnmarkItem } from './SalesControls';
import { autoSyncIfStale } from '@/lib/pos/auto';
import { squareConfig } from '@/lib/pos/square';

export const metadata: Metadata = { title: 'Sales' };

export default async function SalesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') redirect('/');
  const sp = await searchParams;
  const supabase = await createClient();
  await autoSyncIfStale(ws.org.id);
  const [{ data: imports }, { data: locations }, unmatched, menu, { data: org }] = await Promise.all([
    supabase.from('sales_imports').select('id, file_name, period_start, period_end, row_count, net_sales, created_at, locations(name)').eq('org_id', ws.org.id).eq('source', 'file').order('period_start', { ascending: false }).limit(200),
    supabase.from('locations').select('id, name').eq('org_id', ws.org.id).eq('active', true).order('name'),
    // Summed per POS item in the database, all pages (no 1,000-row cut-off).
    fetchAll((a, b) => supabase.rpc('sales_by_item', { p_org: ws.org.id, p_from: null as unknown as string, p_to: null as unknown as string, p_unmatched_only: true }).range(a, b)),
    fetchAll((a, b) => supabase.from('menu_items').select('id, name').eq('org_id', ws.org.id).order('name').order('id').range(a, b)),
    supabase.from('organizations').select('timezone').eq('id', ws.org.id).single(),
  ]);
  const { data: posList } = await supabase.from('pos_connections').select('provider, status, last_sync_at, synced_through, last_error').eq('org_id', ws.org.id).order('provider');
  // POS items already marked as bar drinks or not food sales aren't waiting to be matched.
  const marked = unmatched.filter((u) => u.sales_category === 'alcohol' || u.sales_category === 'not_sales');
  const groups = new Map<string, { key: string; name: string; qty: Decimal; net: Decimal }>();
  for (const u of unmatched.filter((x) => x.sales_category === 'food')) {
    const g = groups.get(u.item_key) ?? { key: u.item_key, name: u.item_name, qty: new Decimal(0), net: new Decimal(0) };
    g.qty = g.qty.plus(parseAmount(u.quantity) ?? 0); g.net = g.net.plus(parseAmount(u.net_sales) ?? 0);
    groups.set(u.item_key, g);
  }
  const unmatchedList = [...groups.values()].sort((a, b) => b.net.comparedTo(a.net));

  return (
    <div className="page wide">
      {sp.imported && <p className="notice ok">Imported {sp.imported} rows.{Number(sp.skipped) > 0 ? ` ${sp.skipped} row${sp.skipped === '1' ? ' was' : 's were'} skipped (totals or unreadable).` : ''}</p>}
      <header className="page-head row">
        <div>
          <p className="eyebrow">Sales</p>
          <h1 className="h3">Sales imports</h1>
          <p className="muted small">Connect {squareConfig() ? 'Square or Toast' : 'Toast'} (beta), or upload an item sales export from any POS. Sales feed the weekly P&amp;L.</p>
        </div>
        <div className="head-actions">
          <Link className="btn btn-ghost" href="/sales/connect">{posList?.length ? 'POS connection' : 'Connect your POS'}</Link>
          <Link className="btn btn-ghost" href="/events">Event invoices</Link>
          <Link className="btn btn-ghost" href="/pnl">Weekly P&amp;L</Link>
        </div>
      </header>
      {(posList ?? []).map((pos) => {
        const name = pos.provider === 'toast' ? 'Toast' : 'Square';
        return (
          <p key={pos.provider} className={pos.status === 'active' && !pos.last_error ? 'notice ok' : 'notice'}>
            {pos.status !== 'active' ? `${name} needs reconnecting, so new sales aren’t arriving. ` : pos.last_error ? `${pos.last_error} ` : `${name} connected${pos.synced_through ? `: sales through ${formatDate(pos.synced_through)}` : ' (first sync pending)'}. `}
            <Link className="inline-link" href="/sales/connect">Manage</Link>
          </p>
        );
      })}

      <SalesImporter locations={locations ?? []} timeZone={org?.timezone ?? null} />

      {unmatchedList.length > 0 && (
        <section aria-labelledby="map-h">
          <h2 id="map-h" className="h4">Match sold items to your menu ({unmatchedList.length})</h2>
          <p className="muted small">Items that aren’t matched can’t be costed in the P&amp;L. Bar drinks, gift cards and merchandise can be marked so they don’t count as food sales. MiseView remembers each choice for future imports.</p>
          <div className="table-wrap">
            <table className="table compact">
              <thead><tr><th scope="col">Item in your POS</th><th scope="col" className="num">Qty</th><th scope="col" className="num">Net sales</th><th scope="col">Menu item</th></tr></thead>
              <tbody>{unmatchedList.map((g) => (
                <tr key={g.key}><td>{g.name}</td><td className="num tnum">{formatQty(g.qty)}</td><td className="num tnum">{formatMoney(g.net)}</td>
                  <td><ItemMapper itemKey={g.key} menu={menu ?? []} /></td></tr>
              ))}</tbody>
            </table>
          </div>
        </section>
      )}

      {marked.length > 0 && (
        <details className="table-toggle">
          <summary>{marked.length} POS item{marked.length === 1 ? '' : 's'} marked as bar drinks or not food sales</summary>
          <ul className="plain-list">{marked.map((m) => (
            <li key={m.item_key} className="small">{m.item_name} <span className="muted">· {m.sales_category === 'alcohol' ? 'bar drink' : 'not food sales'} · {formatMoney(m.net_sales)}</span> <UnmarkItem itemKey={m.item_key} /></li>
          ))}</ul>
        </details>
      )}

      <section aria-labelledby="imp-h">
        <h2 id="imp-h" className="h4">Uploaded files</h2>
        {!imports?.length ? <p className="muted">No sales imported yet.</p> : (
          <div className="table-wrap">
            <table className="table compact">
              <thead><tr><th scope="col">Period</th><th scope="col">File</th><th scope="col">Location</th><th scope="col" className="num">Rows</th><th scope="col" className="num">Net sales</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{imports.map((i) => (
                <tr key={i.id}>
                  <td className="tnum">{formatDate(i.period_start)}{i.period_end !== i.period_start ? ` – ${formatDate(i.period_end)}` : ''}</td>
                  <td>{i.file_name}<div className="muted small">imported {formatDate(i.created_at)}</div></td>
                  <td>{(i.locations as unknown as { name: string } | null)?.name ?? '—'}</td>
                  <td className="num tnum">{i.row_count}</td>
                  <td className="num tnum">{formatMoney(i.net_sales)}</td>
                  <td className="actions"><DeleteImport id={i.id} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

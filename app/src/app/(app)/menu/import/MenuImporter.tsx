'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { parseCsv } from '@/core/csv';
import { detectMenuMapping, menuFromRows, type MenuMapping, type MenuRow } from '@/core/menu-import';
import { formatMoney } from '@/core/format';
import { applyMenuImport, previewMenuFile, previewSquareMenu } from './actions';

const COLS: { key: keyof Omit<MenuMapping, 'headerRow'>; label: string; required: boolean }[] = [
  { key: 'name', label: 'Item name', required: true },
  { key: 'price', label: 'Price', required: true },
  { key: 'variation', label: 'Size / variation (optional)', required: false },
  { key: 'category', label: 'Category (optional)', required: false },
];

export function MenuImporter({ squareReady }: { squareReady: boolean }) {
  const [rows, setRows] = useState<MenuRow[] | null>(null);
  const [source, setSource] = useState<string>('');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [mapping, setMapping] = useState<MenuMapping | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const csv = useMemo(() => (file ? parseCsv(file.text) : []), [file]);
  const headers = mapping ? csv[mapping.headerRow] ?? [] : [];

  const show = (r: MenuRow[], from: string) => {
    setRows(r); setSource(from);
    // Pre-selected: new items with a price and price changes. Items without a price are left for you to decide.
    setPick(new Set(r.filter((x) => x.status === 'new' || x.status === 'price').map((x) => x.key)));
  };

  const loadSquare = () => start(async () => {
    setMsg(null);
    const r = await previewSquareMenu();
    if (r.ok) show(r.rows, 'Square'); else setMsg({ ok: false, text: r.error });
  });

  async function onFile(f: File | undefined) {
    setMsg(null); setRows(null);
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { setMsg({ ok: false, text: 'That file is larger than 5 MB.' }); return; }
    if (!/\.(csv|txt|tsv)$/i.test(f.name)) { setMsg({ ok: false, text: 'Export your menu or item list as a CSV file.' }); return; }
    const text = await f.text();
    setFile({ name: f.name, text });
    setMapping(detectMenuMapping(parseCsv(text)));
  }

  const readFile = () => start(async () => {
    if (!mapping) return;
    const { items } = menuFromRows(csv, mapping);
    if (!items.length) { setMsg({ ok: false, text: 'No menu items could be read with these columns.' }); return; }
    const r = await previewMenuFile(items);
    if (r.ok) show(r.rows, file?.name ?? 'file'); else setMsg({ ok: false, text: r.error });
  });

  const apply = () => start(async () => {
    if (!rows) return;
    const chosen = rows.filter((r) => pick.has(r.key));
    const r = await applyMenuImport({
      add: chosen.filter((x) => x.status === 'new' || x.status === 'no_price').map((x) => ({ name: x.name, price: x.price, category: x.category, alcohol: x.alcohol })),
      prices: chosen.filter((x) => x.status === 'price' && x.menuItemId && x.price).map((x) => ({ id: x.menuItemId!, price: x.price! })),
    });
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setRows(null); setFile(null); setMapping(null);
    setMsg({ ok: true, text: `Added ${r.added} item${r.added === 1 ? '' : 's'} and updated ${r.updated} price${r.updated === 1 ? '' : 's'}.${r.matchedSales ? ` ${r.matchedSales} past sales rows now match these items.` : ''} Next: add each new item’s parts on the Menu page so it can be costed.` });
  });

  const toggle = (k: string) => setPick((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const group = (st: MenuRow['status']) => (rows ?? []).filter((r) => r.status === st);
  const same = group('same').length;

  return (
    <div className="stack">
      {!rows && (
        <div className="equip-grid">
          <div className="equip-card">
            <h2 className="h4">From Square</h2>
            {squareReady ? (
              <>
                <p className="muted small">Reads your Square item library (each size or variation is its own menu item, e.g. “Burger (Double)”).</p>
                <div><button type="button" className="btn btn-sm" disabled={pending} onClick={loadSquare}>{pending ? 'Reading Square…' : 'Load menu from Square'}</button></div>
              </>
            ) : <p className="muted small">Connect Square first on <Link className="inline-link" href="/sales/connect">Sales → Connect your POS</Link>.</p>}
          </div>
          <div className="equip-card">
            <h2 className="h4">From any POS export</h2>
            <p className="muted small">Export your menu or item list (with prices) as a CSV from your POS, then choose it here.</p>
            <input type="file" accept=".csv,.txt,.tsv,text/csv" aria-label="Menu export file" onChange={(e) => onFile(e.target.files?.[0])} />
            {file && mapping && (
              <>
                {COLS.map((c) => (
                  <label key={c.key} className="f small">
                    <span>{c.label}</span>
                    <select value={mapping[c.key] ?? ''} onChange={(e) => setMapping({ ...mapping, [c.key]: e.target.value === '' ? null : Number(e.target.value) })}>
                      <option value="">{c.required ? 'Choose a column…' : 'None'}</option>
                      {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                    </select>
                  </label>
                ))}
                <div><button type="button" className="btn btn-sm" disabled={pending || mapping.name === null || mapping.price === null} onClick={readFile}>{pending ? 'Reading…' : 'Compare with my menu'}</button></div>
              </>
            )}
          </div>
        </div>
      )}

      {msg && <p className={msg.ok ? 'notice ok' : 'err-msg'} role="status">{msg.text}</p>}

      {rows && (
        <section aria-labelledby="rev-h">
          <h2 id="rev-h" className="h4">Review what to change (from {source})</h2>
          <p className="muted small">{same} item{same === 1 ? ' is' : 's are'} already on your menu at the same price. Nothing changes until you click Apply.</p>
          {([['new', 'New items to add'], ['price', 'Price changes'], ['no_price', 'No fixed price (set at the register)']] as const).map(([st, title]) => group(st).length > 0 && (
            <div key={st} className="table-wrap">
              <table className="table compact">
                <caption className="small">{title} ({group(st).length})</caption>
                <thead><tr><th scope="col"><span className="sr-only">Include</span></th><th scope="col">Item</th><th scope="col">Category</th><th scope="col" className="num">{st === 'price' ? 'Now → POS' : 'Price'}</th></tr></thead>
                <tbody>{group(st).map((r) => (
                  <tr key={r.key}>
                    <td><input type="checkbox" aria-label={`Include ${r.name}`} checked={pick.has(r.key)} onChange={() => toggle(r.key)} /></td>
                    <td>{r.name}{r.alcohol && <span className="tag small-gap">bar</span>}{r.priceVaries && <span className="muted small"> · price differs by location</span>}</td>
                    <td className="small">{r.category ?? '—'}</td>
                    <td className="num tnum">{st === 'price' ? `${formatMoney(r.currentPrice)} → ${formatMoney(r.price)}` : r.price ? formatMoney(r.price) : '—'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ))}
          <div className="form-actions">
            <button type="button" className="btn" disabled={pending || pick.size === 0} onClick={apply}>{pending ? 'Applying…' : `Apply ${pick.size} change${pick.size === 1 ? '' : 's'}`}</button>
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setRows(null)}>Cancel</button>
          </div>
        </section>
      )}
    </div>
  );
}

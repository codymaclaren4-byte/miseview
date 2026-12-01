'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { detectMapping, extractSales, parseCsv, type Mapping } from '@/core/csv';
import { formatMoney, formatQty } from '@/core/format';
import { importSales } from './actions';

const ROLES: { key: keyof Omit<Mapping, 'headerRow'>; label: string; required: boolean }[] = [
  { key: 'item', label: 'Item name', required: true },
  { key: 'quantity', label: 'Quantity sold', required: true },
  { key: 'net_sales', label: 'Net sales ($)', required: true },
  { key: 'date', label: 'Date (if each row has one)', required: false },
];

export function SalesImporter({ locations }: { locations: { id: string; name: string }[] }) {
  const router = useRouter();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [locationId, setLocationId] = useState(locations[0]?.id ?? '');
  const [period, setPeriod] = useState({ start: '', end: '' });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const rows = useMemo(() => (file ? parseCsv(file.text) : []), [file]);
  const preview = useMemo(() => (mapping && mapping.item !== null && mapping.quantity !== null && mapping.net_sales !== null ? extractSales(rows, mapping) : null), [rows, mapping]);
  const headers = mapping ? rows[mapping.headerRow] ?? [] : [];

  async function pick(f: File | undefined) {
    setError(null);
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { setError('That file is larger than 5 MB. Export a shorter date range.'); return; }
    if (!/\.(csv|txt|tsv)$/i.test(f.name)) { setError('Export your sales as a CSV file (most POS systems have “Export CSV”).'); return; }
    const text = await f.text();
    const parsed = parseCsv(text);
    if (parsed.length < 2) { setError('That file looks empty.'); return; }
    setFile({ name: f.name, text });
    setMapping(detectMapping(parsed));
  }

  const submit = () => start(async () => {
    if (!file || !mapping) return;
    setError(null);
    const r = await importSales({ fileName: file.name, text: file.text, locationId, mapping, periodStart: period.start, periodEnd: period.end });
    if (!r.ok) { setError(r.error); return; }
    setFile(null); setMapping(null); setPeriod({ start: '', end: '' });
    router.push(`/sales?imported=${r.rows}&skipped=${r.skipped}`);
  });

  return (
    <div className="uploader">
      <label className="dropzone">
        <input type="file" accept=".csv,.txt,.tsv,text/csv" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} disabled={pending} />
        <strong>{file ? file.name : 'Choose your sales export (CSV)'}</strong>
        <span className="muted">Any POS: export “item sales” or “product mix” as CSV, ideally with a date column.</span>
      </label>

      {mapping && (
        <section className="edit-panel plain">
          <h2 className="h4">Check the columns</h2>
          <div className="edit-grid">
            {ROLES.map((role) => (
              <label key={role.key} className="f"><span>{role.label}{role.required ? '' : ' (optional)'}</span>
                <select value={mapping[role.key] ?? ''} onChange={(e) => setMapping({ ...mapping, [role.key]: e.target.value === '' ? null : Number(e.target.value) })}>
                  <option value="">{role.required ? 'Choose a column…' : 'No date column'}</option>
                  {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                </select>
              </label>
            ))}
            {locations.length > 1 && (
              <label className="f"><span>Location</span>
                <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
              </label>
            )}
          </div>
          {mapping.date === null && (
            <div className="edit-grid">
              <label className="f"><span>First day covered</span><input type="date" value={period.start} onChange={(e) => setPeriod({ ...period, start: e.target.value })} /></label>
              <label className="f"><span>Last day covered</span><input type="date" value={period.end} onChange={(e) => setPeriod({ ...period, end: e.target.value })} /></label>
              <p className="muted small wide">Without a date column, a file must cover one week, so sales count in the right week.</p>
            </div>
          )}
        </section>
      )}

      {preview && (
        <section>
          <div className="section-row">
            <h2 className="h4">Preview</h2>
            <span className="tnum"><strong>{formatMoney(preview.totalNet)}</strong> <span className="muted">net sales · {preview.rows.length} rows{preview.dateRange ? ` · ${preview.dateRange.from} to ${preview.dateRange.to}` : ''}</span></span>
          </div>
          <div className="table-wrap">
            <table className="table compact">
              <thead><tr><th scope="col">Date</th><th scope="col">Item</th><th scope="col" className="num">Qty</th><th scope="col" className="num">Net sales</th></tr></thead>
              <tbody>{preview.rows.slice(0, 12).map((r, i) => (
                <tr key={i}><td className="tnum">{r.date ?? '—'}</td><td>{r.item}</td><td className="num tnum">{formatQty(r.quantity)}</td><td className="num tnum">{formatMoney(r.netSales)}</td></tr>
              ))}</tbody>
            </table>
          </div>
          {preview.rows.length > 12 && <p className="muted small">…and {preview.rows.length - 12} more rows.</p>}
          {preview.skipped.length > 0 && (
            <details className="table-toggle">
              <summary>{preview.skipped.length} row{preview.skipped.length === 1 ? '' : 's'} will be skipped</summary>
              <ul className="plain-list">{preview.skipped.slice(0, 30).map((s, i) => <li key={i} className="muted small">Line {s.line}: {s.reason}</li>)}</ul>
            </details>
          )}
          <p className="muted small">Check the total against your POS report before importing.</p>
        </section>
      )}

      {error && <p className="form-status err" role="alert">{error}</p>}
      {preview && (
        <div className="form-actions">
          <button type="button" className="btn" onClick={submit} disabled={pending || !preview.rows.length}>{pending ? 'Importing…' : `Import ${preview.rows.length} rows`}</button>
        </div>
      )}
    </div>
  );
}

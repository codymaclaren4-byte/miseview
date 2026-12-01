'use client';

import { Fragment, useState, useTransition } from 'react';
import { updateLine } from '../actions';

export type LineView = {
  id: string; kind: 'product' | 'fee' | 'credit' | 'tax' | 'other'; description: string; item_code: string | null;
  quantity: string | null; quantity_unit: string | null; unit_price: string | null; line_total: string | null;
  pack_text: string | null; pack_count: string | null; pack_size: string | null; pack_unit: string | null;
  catch_weight: boolean; confidence: string; edited: boolean; flags: string[]; unit_cost: string | null;
  display: { quantity: string; unit_price: string; line_total: string };
};

const KIND_LABEL = { product: 'Product', fee: 'Fee', credit: 'Credit', tax: 'Tax', other: 'Other' };
const trimZeros = (s: string | null) => (s === null ? '' : s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s);

export function LineRow({ line, invoiceId, editable }: { line: LineView; invoiceId: string; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const initial = {
    kind: line.kind, description: line.description, quantity: trimZeros(line.quantity), quantity_unit: line.quantity_unit ?? '',
    unit_price: trimZeros(line.unit_price), line_total: line.line_total ?? '', pack_count: trimZeros(line.pack_count),
    pack_size: trimZeros(line.pack_size), pack_unit: line.pack_unit ?? '', catch_weight: line.catch_weight,
  };
  const [v, setV] = useState(initial);
  const flagged = line.flags.length > 0;
  const pack = line.pack_text || [trimZeros(line.pack_count), trimZeros(line.pack_size) && `${trimZeros(line.pack_size)} ${line.pack_unit ?? ''}`].filter(Boolean).join(' × ') || '—';

  const save = () => start(async () => {
    setError(null);
    const r = await updateLine(line.id, invoiceId, v);
    if (!r.ok) setError(r.error); else setEditing(false);
  });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setV({ ...v, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });

  return (
    <Fragment>
      <tr className={`${flagged ? 'flagged' : ''} kind-${line.kind}`}>
        <td>
          <div className="item-desc">{line.description}</div>
          <div className="item-meta">
            {line.kind !== 'product' && <span className="tag">{KIND_LABEL[line.kind]}</span>}
            {line.item_code && <span className="mono">{line.item_code}</span>}
            {line.catch_weight && <span className="tag">Catch weight</span>}
            {line.edited && <span className="tag tag-info">Edited</span>}
          </div>
          {flagged && <ul className="line-flags">{line.flags.map((f) => <li key={f}>{f}</li>)}</ul>}
        </td>
        <td className="num tnum">{line.display.quantity}{line.quantity_unit ? <span className="unit"> {line.quantity_unit}</span> : null}</td>
        <td className="pack">{pack}</td>
        <td className="num tnum">{line.display.unit_price}</td>
        <td className="num tnum">{line.display.line_total}</td>
        <td className="num tnum">{line.unit_cost ?? <span className="muted">—</span>}</td>
        <td className="actions">{editable && !editing && <button type="button" className="link-btn" onClick={() => setEditing(true)}>Edit</button>}</td>
      </tr>
      {editing && (
        <tr className="edit-row">
          <td colSpan={7}>
            <div className="edit-grid lines">
              <label className="f wide"><span>Description</span><input value={v.description} onChange={set('description')} maxLength={300} /></label>
              <label className="f"><span>Type</span>
                <select value={v.kind} onChange={set('kind')}>{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              </label>
              <label className="f"><span>Quantity</span><input inputMode="decimal" value={v.quantity} onChange={set('quantity')} /></label>
              <label className="f"><span>Billed per</span><input value={v.quantity_unit} onChange={set('quantity_unit')} maxLength={30} placeholder="CS, LB, EA" /></label>
              <label className="f"><span>Price</span><input inputMode="decimal" value={v.unit_price} onChange={set('unit_price')} /></label>
              <label className="f"><span>Line total</span><input inputMode="decimal" value={v.line_total} onChange={set('line_total')} /></label>
              <label className="f"><span>Pack count</span><input inputMode="decimal" value={v.pack_count} onChange={set('pack_count')} placeholder="e.g. 4" /></label>
              <label className="f"><span>Pack size</span><input inputMode="decimal" value={v.pack_size} onChange={set('pack_size')} placeholder="e.g. 1" /></label>
              <label className="f"><span>Pack unit</span><input value={v.pack_unit} onChange={set('pack_unit')} maxLength={12} placeholder="GAL, LB, OZ, CT" /></label>
              <label className="check"><input type="checkbox" checked={v.catch_weight} onChange={set('catch_weight')} /> Billed by actual weight</label>
            </div>
            {error && <p className="form-status err" role="alert">{error}</p>}
            <div className="form-actions">
              <button type="button" className="btn btn-sm" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Save line'}</button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setV(initial); setEditing(false); setError(null); }} disabled={pending}>Cancel</button>
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

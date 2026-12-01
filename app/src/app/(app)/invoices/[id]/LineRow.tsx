'use client';

import { Fragment, useState, useTransition } from 'react';
import { deleteLine, updateLine } from '../actions';
import { categoryLabel, countsInFoodCost, isNonFood, type CategoryId } from '@/core/categories';
import { KIND_LABEL, LineFields, type LineDraft } from './LineFields';

export type LineView = {
  id: string; kind: LineDraft['kind']; description: string; item_code: string | null;
  quantity: string | null; quantity_unit: string | null; unit_price: string | null; line_total: string | null;
  pack_text: string | null; pack_count: string | null; pack_size: string | null; pack_unit: string | null;
  catch_weight: boolean; confidence: string; edited: boolean; flags: string[]; unit_cost: string | null; looksLikeFood: boolean; updated_at?: string | null;
  category: string;
  display: { quantity: string; unit_price: string; line_total: string };
};

const trimZeros = (s: string | null) => (s === null ? '' : s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s);

export function LineRow({ line, invoiceId, editable }: { line: LineView; invoiceId: string; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const initial: LineDraft = {
    kind: line.kind, description: line.description, quantity: trimZeros(line.quantity), quantity_unit: line.quantity_unit ?? '',
    unit_price: trimZeros(line.unit_price), line_total: line.line_total ?? '', pack_count: trimZeros(line.pack_count),
    pack_size: trimZeros(line.pack_size), pack_unit: line.pack_unit ?? '', catch_weight: line.catch_weight,
    category: line.category as CategoryId,
  };
  const [v, setV] = useState(initial);
  const flagged = line.flags.length > 0;
  const pack = line.pack_text || [trimZeros(line.pack_count), trimZeros(line.pack_size) && `${trimZeros(line.pack_size)} ${line.pack_unit ?? ''}`].filter(Boolean).join(' × ') || '—';
  const isGoods = line.kind === 'product' || line.kind === 'credit';
  // A line that looks like food gets the amber "check" warning instead of the gray non-food styling.
  const notFood = isGoods && isNonFood(line.category) && !line.looksLikeFood;
  const notCounted = isGoods && !countsInFoodCost(line.category);

  const save = () => start(async () => {
    setError(null);
    const r = await updateLine(line.id, invoiceId, v, line.updated_at ?? null);
    if (!r.ok) setError(r.error); else setEditing(false);
  });
  const remove = () => {
    if (!confirm(`Remove “${line.description}” from this invoice?`)) return;
    start(async () => {
      const r = await deleteLine(line.id, invoiceId);
      if (!r.ok) setError(r.error);
    });
  };

  return (
    <Fragment>
      <tr className={`${flagged ? 'flagged' : ''}${notFood ? ' non-food' : ''} kind-${line.kind}`}>
        <td>
          <div className="item-desc">{line.description}</div>
          <div className="item-meta">
            {isGoods ? <span className="tag">{categoryLabel(line.category)}</span> : <span className="tag">{KIND_LABEL[line.kind]}</span>}
            {line.item_code && <span className="mono">{line.item_code}</span>}
            {notFood && <span className="tag tag-nonfood">Not food · not in food cost</span>}
            {notCounted && !notFood && !line.looksLikeFood && <span className="tag tag-nonfood">Not in food cost</span>}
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
            <LineFields v={v} onChange={setV} />
            {error && <p className="form-status err" role="alert">{error}</p>}
            <div className="form-actions">
              <button type="button" className="btn btn-sm" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Save line'}</button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setV(initial); setEditing(false); setError(null); }} disabled={pending}>Cancel</button>
              <button type="button" className="link-btn danger push-right" onClick={remove} disabled={pending}>Remove line</button>
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

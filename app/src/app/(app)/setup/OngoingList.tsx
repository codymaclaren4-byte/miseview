'use client';

import { useState, useTransition } from 'react';
import { deleteOngoing, updateOngoing } from './actions';
import { RECIPE_UNITS, UNIT_LABELS } from '@/core/costing';

export type OngoingRow = { id: string; name: string; quantity: string; unit: string; costText: string; active: boolean; equipment: string | null; location: string | null };

export function OngoingList({ rows }: { rows: OngoingRow[] }) {
  if (!rows.length) return <p className="muted small">Nothing yet. Items like fryer oil, gloves or to-go boxes that aren’t in recipes can be added from the questions above.</p>;
  return <ul className="plain-list">{rows.map((r) => <OngoingItem key={r.id} r={r} />)}</ul>;
}

function OngoingItem({ r }: { r: OngoingRow }) {
  const [edit, setEdit] = useState(false);
  const [qty, setQty] = useState(r.quantity);
  const [unit, setUnit] = useState(r.unit);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!edit) {
    return (
      <li>{r.name}: <span className="tnum">{r.quantity} {r.unit}</span> per week <span className="muted">· {r.costText}{r.location ? ` · ${r.location}` : ''}</span>
        {r.equipment
          ? <> <span className="muted small">(set on <a href="/equipment">Equipment</a>: {r.equipment})</span></>
          : <>
              <button type="button" className="link-btn small-gap" onClick={() => setEdit(true)}>Edit</button>
              <button type="button" className="link-btn small-gap danger" disabled={pending} onClick={() => { if (confirm('Remove this weekly usage?')) start(async () => { const x = await deleteOngoing(r.id); setErr(x.ok ? null : x.error); }); }}>Remove</button>
            </>}
        {err && <span className="err-msg"> {err}</span>}
      </li>
    );
  }
  return (
    <li className="inline-edit wrap">
      {r.name}: <input aria-label="Amount per week" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
      <select aria-label="Unit" value={unit} onChange={(e) => setUnit(e.target.value)}>{RECIPE_UNITS.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}</select>
      per week
      <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const x = await updateOngoing(r.id, qty, unit, true); if (!x.ok) setErr(x.error); else setEdit(false); })}>Save</button>
      <button type="button" className="link-btn" onClick={() => setEdit(false)}>Cancel</button>
      {err && <span className="err-msg">{err}</span>}
    </li>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { setOpenedOn } from './actions';

/** Inline editor for the restaurant's opening date (All time card). */
export function OpenedOnForm({ current, max, label }: { current: string | null; max: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(current ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <button type="button" className="link-btn" onClick={() => setOpen(true)}>{label}</button>;
  return (
    <span className="inline-edit">
      <input type="date" aria-label="Date the restaurant opened" value={v} max={max} min="1900-01-01" onChange={(e) => setV(e.target.value)} />
      <button type="button" className="btn btn-sm" disabled={pending}
        onClick={() => start(async () => { const r = await setOpenedOn(v); if (!r.ok) setError(r.error); else { setError(null); setOpen(false); } })}>Save</button>
      <button type="button" className="link-btn" disabled={pending} onClick={() => { setOpen(false); setError(null); setV(current ?? ''); }}>Cancel</button>
      {error && <span className="err-msg" role="alert">{error}</span>}
    </span>
  );
}

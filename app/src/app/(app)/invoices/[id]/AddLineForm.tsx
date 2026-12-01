'use client';

import { useState, useTransition } from 'react';
import { addLine } from '../actions';
import { EMPTY_LINE, LineFields } from './LineFields';

export function AddLineForm({ invoiceId }: { invoiceId: string }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(EMPTY_LINE);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return <button type="button" className="link-btn add-line" onClick={() => setOpen(true)}>+ Add a line that was missed</button>;
  }
  const save = () => start(async () => {
    setError(null);
    const r = await addLine(invoiceId, v);
    if (!r.ok) { setError(r.error); return; }
    setV(EMPTY_LINE);
    setOpen(false);
  });
  return (
    <section className="edit-panel" aria-label="Add a line">
      <h3 className="h4">Add a line</h3>
      <LineFields v={v} onChange={setV} />
      {error && <p className="form-status err" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn btn-sm" onClick={save} disabled={pending}>{pending ? 'Adding…' : 'Add line'}</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setOpen(false); setV(EMPTY_LINE); setError(null); }} disabled={pending}>Cancel</button>
      </div>
    </section>
  );
}

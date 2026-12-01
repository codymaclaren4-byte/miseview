'use client';

import { useState, useTransition } from 'react';
import { updateHeader, type HeaderEditInput } from '../actions';

type Values = { supplier_name: string; invoice_number: string; invoice_date: string; subtotal: string; tax: string; total: string };

export function HeaderForm({ invoiceId, editable, values, display }: {
  invoiceId: string; editable: boolean; values: Values;
  display: { invoice_date: string; subtotal: string; tax: string; total: string };
}) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(values);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!editing) {
    return (
      <section className="summary" aria-label="Invoice summary">
        <dl className="facts five">
          <div><dt>Supplier</dt><dd>{values.supplier_name || '—'}</dd></div>
          <div><dt>Invoice date</dt><dd className="tnum">{display.invoice_date}</dd></div>
          <div><dt>Subtotal</dt><dd className="tnum">{display.subtotal}</dd></div>
          <div><dt>Tax</dt><dd className="tnum">{display.tax}</dd></div>
          <div><dt>Total</dt><dd className="tnum">{display.total}</dd></div>
        </dl>
        {editable && <button type="button" className="link-btn" onClick={() => setEditing(true)}>Correct invoice details</button>}
      </section>
    );
  }

  const set = (k: keyof Values) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  const save = () => start(async () => {
    setError(null);
    const r = await updateHeader(invoiceId, v satisfies HeaderEditInput);
    if (!r.ok) setError(r.error); else setEditing(false);
  });

  return (
    <section className="edit-panel" aria-label="Edit invoice details">
      <div className="edit-grid">
        <label className="f"><span>Supplier</span><input value={v.supplier_name} onChange={set('supplier_name')} maxLength={160} /></label>
        <label className="f"><span>Invoice number</span><input value={v.invoice_number} onChange={set('invoice_number')} maxLength={80} /></label>
        <label className="f"><span>Invoice date</span><input type="date" value={v.invoice_date} onChange={set('invoice_date')} /></label>
        <label className="f"><span>Subtotal</span><input inputMode="decimal" value={v.subtotal} onChange={set('subtotal')} /></label>
        <label className="f"><span>Tax</span><input inputMode="decimal" value={v.tax} onChange={set('tax')} /></label>
        <label className="f"><span>Total</span><input inputMode="decimal" value={v.total} onChange={set('total')} /></label>
      </div>
      {error && <p className="form-status err" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn btn-sm" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setV(values); setEditing(false); setError(null); }} disabled={pending}>Cancel</button>
      </div>
    </section>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { deleteIngredient, updateIngredient } from '../actions';
import { IngredientFields, type IngredientDraft } from '../IngredientFields';

export function EditIngredient({ id, initial, canDelete }: { id: string; initial: IngredientDraft; canDelete: boolean }) {
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const changed = JSON.stringify(v) !== JSON.stringify(initial);
  const save = () => start(async () => {
    const r = await updateIngredient(id, v);
    setMsg(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: r.error });
  });
  const remove = () => {
    if (!confirm('Delete this ingredient? Its purchases stay on their invoices but are no longer linked to anything. This can’t be undone.')) return;
    start(async () => { const r = await deleteIngredient(id); if (r && !r.ok) setMsg({ ok: false, text: r.error }); });
  };
  return (
    <section className="edit-panel plain" aria-label="Ingredient details">
      <IngredientFields v={v} onChange={(n) => { setV(n); setMsg(null); }} />
      {msg && <p className={`form-status ${msg.ok ? 'ok' : 'err'}`} role="status">{msg.text}</p>}
      <div className="form-actions">
        <button type="button" className="btn btn-sm" onClick={save} disabled={pending || !changed}>{pending ? 'Saving…' : 'Save changes'}</button>
        {canDelete && <button type="button" className="link-btn danger push-right" onClick={remove} disabled={pending}>Delete ingredient</button>}
      </div>
    </section>
  );
}

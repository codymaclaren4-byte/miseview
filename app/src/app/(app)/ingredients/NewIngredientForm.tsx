'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createIngredient } from './actions';
import { IngredientFields, type IngredientDraft } from './IngredientFields';

const EMPTY: IngredientDraft = { name: '', category: 'other', dimension: 'mass', density: '', yield_pct: '100', not_food: false, notes: '' };

export function NewIngredientForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <button type="button" className="btn" onClick={() => setOpen(true)}>New ingredient</button>;
  const save = () => start(async () => {
    setError(null);
    const r = await createIngredient(v);
    if (!r.ok) { setError(r.error); return; }
    router.push(`/ingredients/${r.id}`);
  });
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="New ingredient">
      <div className="modal">
        <h2 className="h4">New ingredient</h2>
        <IngredientFields v={v} onChange={setV} />
        {error && <p className="form-status err" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-sm" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Create'}</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setOpen(false); setV(EMPTY); setError(null); }}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

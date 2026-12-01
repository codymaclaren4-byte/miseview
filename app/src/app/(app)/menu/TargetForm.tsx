'use client';

import { useState, useTransition } from 'react';
import { setFoodCostTarget } from './actions';

export function TargetForm({ current, canEdit }: { current: string; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!canEdit) return null;
  if (!open) return <button type="button" className="link-btn" onClick={() => setOpen(true)}>Change</button>;
  return (
    <span className="inline-edit">
      <input aria-label="Food cost target %" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} size={5} />%
      <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await setFoodCostTarget(v); if (!r.ok) setError(r.error); else setOpen(false); })}>Save</button>
      {error && <span className="err-msg">{error}</span>}
    </span>
  );
}

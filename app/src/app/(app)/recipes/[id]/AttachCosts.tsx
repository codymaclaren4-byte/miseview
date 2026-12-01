'use client';

import { useState, useTransition } from 'react';
import { removeAddon, saveAddon, suggestCoverage, type CoverageSuggestion } from '../addon-actions';
import { RECIPE_UNITS, UNIT_LABELS, type RecipeUnit } from '@/core/costing';

export type AttachedRow = { id: string; ingredientId: string; ingredientName: string; batches: string; coversQty: string; coversUnit: string; perUnitText: string | null };
type Draft = { ingredientId: string; batches: string; coversQty: string; coversUnit: RecipeUnit | '' };

export function AttachCosts({ recipeId, recipeName, ingredients, attached, prefill, readNote }: {
  recipeId: string; recipeName: string; ingredients: { id: string; name: string }[]; attached: AttachedRow[];
  prefill: Draft; readNote: string | null;
}) {
  const [open, setOpen] = useState(attached.length === 0 && Boolean(readNote));
  const [d, setD] = useState<Draft>(prefill);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<CoverageSuggestion | null>(null);
  const [pending, start] = useTransition();
  const ingName = ingredients.find((i) => i.id === d.ingredientId)?.name ?? 'the ingredient';

  const save = () => start(async () => {
    setError(null);
    const r = await saveAddon({ id: editingId ?? '', recipe_id: recipeId, ingredient_id: d.ingredientId, batches: d.batches, covers_qty: d.coversQty, covers_unit: d.coversUnit as RecipeUnit });
    if (!r.ok) { setError(r.error); return; }
    setOpen(false); setSuggestion(null); setEditingId(null);
  });
  const suggest = () => start(async () => {
    setError(null); setSuggestion(null);
    const r = await suggestCoverage(recipeId, d.ingredientId);
    if (!r.ok) { setError(r.error); return; }
    setSuggestion(r.suggestion);
  });

  return (
    <section aria-labelledby="attach-h" className="edit-panel">
      <div className="section-row">
        <h2 id="attach-h" className="h4">Used on an ingredient (marinade, breading, brine)</h2>
      </div>
      <p className="muted small">If {recipeName} isn’t portioned per plate but used on an ingredient, say how much one batch covers. Every dish using that ingredient then carries its share automatically, e.g. 1 batch per 40 lb of chicken: 5 oz of chicken carries 5/640 of the batch cost.</p>

      {attached.length > 0 && (
        <ul className="addon-list">
          {attached.map((a) => (
            <li key={a.id}>
              <strong>{a.batches === '1' ? '1 batch' : `${a.batches} batches`}</strong> per {a.coversQty} {a.coversUnit} of <strong>{a.ingredientName}</strong>
              {a.perUnitText && <span className="muted"> · adds {a.perUnitText}</span>}
              {' '}<button type="button" className="link-btn" disabled={pending} onClick={() => { setEditingId(a.id); setD({ ingredientId: a.ingredientId, batches: a.batches, coversQty: a.coversQty, coversUnit: a.coversUnit as RecipeUnit }); setOpen(true); }}>Change</button>
              {' '}<button type="button" className="link-btn danger" disabled={pending} onClick={() => { if (confirm(`Stop adding ${recipeName} to ${a.ingredientName}?`)) start(async () => { const r = await removeAddon(a.id, recipeId); if (!r.ok) setError(r.error); }); }}>Remove</button>
            </li>
          ))}
        </ul>
      )}

      {readNote && <p className="notice">The imported recipe says: “{readNote}”. Check the amounts below, then attach it.</p>}

      {!open ? (
        <button type="button" className="link-btn add-line" onClick={() => { setEditingId(null); setD(prefill); setOpen(true); }}>+ Attach to an ingredient</button>
      ) : (
        <div className="attach-form">
          <div className="edit-grid">
            <label className="f"><span>Batches</span><input inputMode="decimal" value={d.batches} onChange={(e) => setD({ ...d, batches: e.target.value })} /></label>
            <label className="f"><span>Covers this much</span><input inputMode="decimal" value={d.coversQty} onChange={(e) => setD({ ...d, coversQty: e.target.value })} placeholder="e.g. 40" /></label>
            <label className="f"><span>Unit</span>
              <select value={d.coversUnit} onChange={(e) => setD({ ...d, coversUnit: e.target.value as RecipeUnit | '' })}>
                <option value="">Unit…</option>
                {RECIPE_UNITS.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}
              </select>
            </label>
            <label className="f wide"><span>Of ingredient</span>
              <select value={d.ingredientId} onChange={(e) => { setD({ ...d, ingredientId: e.target.value }); setSuggestion(null); }}>
                <option value="">Choose ingredient…</option>
                {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
            </label>
          </div>
          {d.batches && d.coversQty && d.coversUnit && d.ingredientId && (
            <p className="small">Reads as: <strong>{d.batches} batch{d.batches === '1' ? '' : 'es'} of {recipeName} per {d.coversQty} {d.coversUnit} of {ingName}</strong>.</p>
          )}
          {suggestion && (
            <div className="notice">
              <strong>AI estimate (not saved):</strong> about {suggestion.covers_qty} {suggestion.covers_unit} of {ingName} per batch · {suggestion.confidence} confidence. {suggestion.reason}
              {' '}<button type="button" className="link-btn" onClick={() => { setD({ ...d, coversQty: suggestion.covers_qty, coversUnit: suggestion.covers_unit }); setSuggestion(null); }}>Use this estimate</button>
              <span className="addon-note">Only an estimate. Check it against how your kitchen actually uses a batch.</span>
            </div>
          )}
          {error && <p className="form-status err" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="btn btn-sm" onClick={save} disabled={pending || !d.ingredientId}>{pending ? 'Saving…' : 'Attach'}</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={suggest} disabled={pending || !d.ingredientId} title={!d.ingredientId ? 'Choose the ingredient first' : undefined}>Suggest with AI</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setOpen(false); setError(null); setSuggestion(null); setEditingId(null); }} disabled={pending}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}

'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { deleteRecipe, saveRecipe, type RecipeInput } from './actions';
import { createIngredient } from '../ingredients/actions';
import { RECIPE_UNITS, UNIT_LABELS, type YieldUnit } from '@/core/costing';

// hidden: archived ingredient / recipe that isn't marked prep. Only listed on lines that already use it.
export type EditorIngredient = { id: string; name: string; dimension: 'mass' | 'volume' | 'count'; hidden?: boolean };
export type EditorRecipe = { id: string; name: string; yieldUnit: string; hidden?: boolean };
type Line = { ref: string; quantity: string; unit: YieldUnit | ''; note: string; raw_text: string; suggest?: { ref: string; name: string } };
export type EditorInitial = {
  name: string; is_prep: boolean; yield_qty: string; yield_unit: YieldUnit; category: string; notes: string; status: 'draft' | 'active';
  lines: Line[];
  updated_at?: string | null; // when this copy was loaded (to catch someone else's newer save)
};

const UNIT_GROUPS: { label: string; units: YieldUnit[] }[] = [
  { label: 'Weight', units: ['g', 'kg', 'oz', 'lb'] },
  { label: 'Volume', units: ['ml', 'l', 'tsp', 'tbsp', 'fl oz', 'cup', 'pt', 'qt', 'gal'] },
  { label: 'Count', units: ['ea', 'dozen'] },
];

function UnitSelect({ value, onChange, allowPortion, portionOnly = false, id }: { value: string; onChange: (v: YieldUnit | '') => void; allowPortion: boolean; portionOnly?: boolean; id?: string }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value as YieldUnit | '')}>
      <option value="">Unit…</option>
      {allowPortion && <option value="portion">{UNIT_LABELS.portion}</option>}
      {!portionOnly && UNIT_GROUPS.map((g) => (
        <optgroup key={g.label} label={g.label}>{g.units.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}</optgroup>
      ))}
    </select>
  );
}

export function RecipeEditor({ id, initial, ingredients: initialIngredients, recipes, canDelete }: {
  id: string | null; initial: EditorInitial; ingredients: EditorIngredient[]; recipes: EditorRecipe[]; canDelete: boolean;
}) {
  const router = useRouter();
  const [r, setR] = useState(initial);
  const [loadedAt, setLoadedAt] = useState(initial.updated_at ?? null);
  const [ingredients, setIngredients] = useState(initialIngredients);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const [newIng, setNewIng] = useState<{ line: number; name: string; dimension: EditorIngredient['dimension'] } | null>(null);
  // Archived ingredients and recipes that are no longer prep stay selectable only on lines that already use them.
  const inUse = useMemo(() => new Set(initial.lines.map((l) => l.ref)), [initial.lines]);
  const prepRecipes = useMemo(() => recipes.filter((x) => x.id !== id && (!x.hidden || inUse.has(`r:${x.id}`))), [recipes, id, inUse]);
  const ingredientOptions = useMemo(() => ingredients.filter((g) => !g.hidden || inUse.has(`i:${g.id}`)), [ingredients, inUse]);

  const setLine = (i: number, patch: Partial<Line>) => { setSaved(false); setR({ ...r, lines: r.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) }); };
  const addLine = () => setR({ ...r, lines: [...r.lines, { ref: '', quantity: '', unit: '', note: '', raw_text: '' }] });
  const removeLine = (i: number) => setR({ ...r, lines: r.lines.filter((_, k) => k !== i) });
  const move = (i: number, d: -1 | 1) => {
    const j = i + d; if (j < 0 || j >= r.lines.length) return;
    const lines = [...r.lines]; [lines[i], lines[j]] = [lines[j], lines[i]]; setR({ ...r, lines });
  };

  const toInput = (): RecipeInput => ({
    name: r.name, is_prep: r.is_prep, yield_qty: r.yield_qty, yield_unit: r.yield_unit, category: r.category, notes: r.notes, status: r.status,
    lines: r.lines.filter((l) => l.ref || l.raw_text || l.quantity).map((l) => ({
      ingredient_id: l.ref.startsWith('i:') ? l.ref.slice(2) : '',
      sub_recipe_id: l.ref.startsWith('r:') ? l.ref.slice(2) : '',
      raw_text: l.ref ? '' : l.raw_text, quantity: l.quantity, unit: l.unit, note: l.note,
    })),
  });

  const save = (status: 'draft' | 'active' = r.status) => start(async () => {
    setError(null);
    const res = await saveRecipe(id, { ...toInput(), status }, loadedAt);
    if (!res.ok) { setError(res.error); return; }
    setLoadedAt(res.updatedAt ?? null);
    setSaved(true);
    if (!id) router.push(`/recipes/${res.id}`); else router.refresh();
  });

  const createIng = () => newIng && start(async () => {
    const res = await createIngredient({ name: newIng.name, category: 'other', dimension: newIng.dimension });
    if (!res.ok) { setError(res.error); return; }
    setIngredients([...ingredients, { id: res.id, name: newIng.name, dimension: newIng.dimension }].sort((a, b) => a.name.localeCompare(b.name)));
    setLine(newIng.line, { ref: `i:${res.id}` });
    setNewIng(null);
  });

  const unlinked = r.lines.filter((l) => !l.ref && l.raw_text).length;

  return (
    <div className="recipe-editor">
      <section className="edit-panel plain">
        <div className="edit-grid">
          <label className="f wide"><span>Recipe name</span><input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} maxLength={160} /></label>
          <label className="f"><span>Makes</span><input inputMode="decimal" value={r.yield_qty} onChange={(e) => setR({ ...r, yield_qty: e.target.value })} /></label>
          <label className="f"><span>Yield unit</span><UnitSelect value={r.yield_unit} onChange={(u) => u && setR({ ...r, yield_unit: u })} allowPortion /></label>
          <label className="f"><span>Category (optional)</span><input value={r.category} onChange={(e) => setR({ ...r, category: e.target.value })} maxLength={60} placeholder="e.g. Sandwiches, Sauces" /></label>
          <label className="check"><input type="checkbox" checked={r.is_prep} onChange={(e) => setR({ ...r, is_prep: e.target.checked })} /> Prep recipe (used inside other recipes, e.g. a sauce or dough)</label>
        </div>
      </section>

      <section aria-labelledby="ing-h" className="recipe-lines">
        <div className="section-row">
          <h2 id="ing-h" className="h4">Ingredients</h2>
          <span className="muted small">Enter the amount used for the whole yield above.</span>
        </div>
        {unlinked > 0 && <p className="notice">{unlinked} line{unlinked === 1 ? '' : 's'} from the import still need an ingredient chosen (shown in amber).</p>}
        {r.lines.map((l, i) => {
          const isSub = l.ref.startsWith('r:');
          // A prep recipe that makes "portions" has no weight or volume, so it can only be used by the portion.
          const portionOnly = isSub && recipes.find((x) => `r:${x.id}` === l.ref)?.yieldUnit === 'portion';
          return (
            <div key={i} className="recipe-line">
              <label className="f ing"><span>Ingredient or prep recipe</span>
                <select value={l.ref} onChange={(e) => { if (e.target.value === '__new') { setNewIng({ line: i, name: l.raw_text || '', dimension: 'mass' }); return; } const v = e.target.value; const sub = recipes.find((x) => `r:${x.id}` === v); setLine(i, sub?.yieldUnit === 'portion' ? { ref: v, unit: 'portion' } : { ref: v, unit: !v.startsWith('r:') && l.unit === 'portion' ? '' : l.unit }); }}>
                  <option value="">Choose…</option>
                  <option value="__new">+ New ingredient…</option>
                  <optgroup label="Ingredients">{ingredientOptions.map((g) => <option key={g.id} value={`i:${g.id}`}>{g.name}{g.hidden ? ' (archived)' : ''}</option>)}</optgroup>
                  {prepRecipes.length > 0 && <optgroup label="Prep recipes">{prepRecipes.map((x) => <option key={x.id} value={`r:${x.id}`}>{x.name}{x.hidden ? ' (not a prep recipe)' : ''}</option>)}</optgroup>}
                </select>
              </label>
              <label className="f"><span>Amount</span><input inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} placeholder="e.g. 2" /></label>
              <label className="f"><span>Unit</span><UnitSelect value={l.unit} onChange={(u) => setLine(i, { unit: u })} allowPortion={isSub} portionOnly={portionOnly} /></label>
              <label className="f"><span>Note</span><input value={l.note} onChange={(e) => setLine(i, { note: e.target.value })} maxLength={200} placeholder="optional, e.g. diced" /></label>
              <div className="line-btns">
                <button type="button" className="link-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
                <button type="button" className="link-btn" onClick={() => move(i, 1)} disabled={i === r.lines.length - 1} aria-label="Move down">↓</button>
                <button type="button" className="link-btn danger" onClick={() => removeLine(i)} aria-label="Remove line">Remove</button>
              </div>
              {!l.ref && l.raw_text && (
                <p className="raw">From import: “{l.raw_text}”. Choose the matching ingredient
                  {l.suggest && <> or <button type="button" className="link-btn" onClick={() => setLine(i, { ref: l.suggest!.ref })}>use {l.suggest.name}</button></>}.
                </p>
              )}
            </div>
          );
        })}
        <button type="button" className="link-btn add-line" onClick={addLine}>+ Add ingredient</button>
      </section>

      <label className="f"><span>Method / notes (optional)</span>
        <textarea value={r.notes} onChange={(e) => setR({ ...r, notes: e.target.value })} maxLength={4000} rows={4} />
      </label>

      {error && <p className="form-status err" role="alert">{error}</p>}
      {saved && !error && <p className="form-status ok" role="status">Saved. Costs below are updated.</p>}
      <div className="form-actions">
        <button type="button" className="btn" onClick={() => save('active')} disabled={pending}>{pending ? 'Saving…' : r.status === 'draft' ? 'Save and mark ready' : 'Save recipe'}</button>
        {r.status === 'draft' && <button type="button" className="btn btn-ghost" onClick={() => save('draft')} disabled={pending}>Save as draft</button>}
        {id && canDelete && <button type="button" className="link-btn danger push-right" disabled={pending}
          onClick={() => { if (confirm('Delete this recipe? This can’t be undone.')) start(async () => { const res = await deleteRecipe(id); if (res && !res.ok) setError(res.error); }); }}>Delete recipe</button>}
      </div>

      {newIng && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="New ingredient">
          <div className="modal">
            <h2 className="h4">New ingredient</h2>
            <div className="edit-grid">
              <label className="f wide"><span>Name</span><input value={newIng.name} onChange={(e) => setNewIng({ ...newIng, name: e.target.value })} maxLength={120} autoFocus /></label>
              <label className="f"><span>Measured by</span>
                <select value={newIng.dimension} onChange={(e) => setNewIng({ ...newIng, dimension: e.target.value as EditorIngredient['dimension'] })}>
                  <option value="mass">Weight</option><option value="volume">Volume</option><option value="count">Count</option>
                </select>
              </label>
            </div>
            <p className="muted small">Its price will come from your invoices once you match a purchase to it.</p>
            <div className="form-actions">
              <button type="button" className="btn btn-sm" onClick={createIng} disabled={pending || !newIng.name.trim()}>Create</button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setNewIng(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export const EMPTY_RECIPE: EditorInitial = {
  name: '', is_prep: false, yield_qty: '1', yield_unit: 'portion', category: '', notes: '', status: 'active',
  lines: [{ ref: '', quantity: '', unit: '', note: '', raw_text: '' }],
};
export { RECIPE_UNITS };

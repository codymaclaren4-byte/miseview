'use client';

import { useState, useTransition } from 'react';
import { deleteMenuItem, saveMenuItem } from './actions';
import { createIngredient } from '../ingredients/actions';
import { checkMissingParts, type MissingSuggestion } from './check-actions';
import { UNIT_LABELS, type YieldUnit } from '@/core/costing';

export type PartIngredient = { id: string; name: string; dimension: 'mass' | 'volume' | 'count' };
export type PartRecipe = { id: string; name: string; yieldUnit: string; isPrep: boolean };
/** ref: "i:<ingredient id>" or "r:<recipe id>" */
export type Part = { ref: string; quantity: string; unit: YieldUnit | ''; note: string };
export type MenuDraft = { name: string; price: string; category: string; active: boolean; sales_category?: 'food' | 'alcohol'; parts: Part[]; updated_at?: string | null };

const GROUPS: { label: string; units: YieldUnit[] }[] = [
  { label: 'Weight', units: ['g', 'kg', 'oz', 'lb'] },
  { label: 'Volume', units: ['ml', 'l', 'tsp', 'tbsp', 'fl oz', 'cup', 'pt', 'qt', 'gal'] },
  { label: 'Count', units: ['ea', 'dozen'] },
];
const EMPTY_PART: Part = { ref: '', quantity: '', unit: '', note: '' };

function unitChoices(ref: string, recipes: PartRecipe[]): { portionOnly: boolean; allowPortion: boolean } {
  if (!ref.startsWith('r:')) return { portionOnly: false, allowPortion: false };
  const r = recipes.find((x) => `r:${x.id}` === ref);
  return { portionOnly: r?.yieldUnit === 'portion', allowPortion: r?.yieldUnit === 'portion' };
}

export function MenuItemForm({ id, initial, ingredients: initialIngredients, recipes, label = 'Edit', canDelete = false }: {
  id: string | null; initial?: MenuDraft; ingredients: PartIngredient[]; recipes: PartRecipe[]; label?: string; canDelete?: boolean;
}) {
  const start0: MenuDraft = initial ?? { name: '', price: '', category: '', active: true, parts: [{ ...EMPTY_PART }] };
  const [loadedAt, setLoadedAt] = useState(initial?.updated_at ?? null);
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<MenuDraft>(start0);
  const [ingredients, setIngredients] = useState(initialIngredients);
  const [newIng, setNewIng] = useState<{ part: number; name: string; dimension: PartIngredient['dimension'] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [savedId, setSavedId] = useState<string | null>(null);   // a new item after its first save
  const [check, setCheck] = useState<{ suggestions: MissingSuggestion[] | null; error: string | null; running: boolean; added: Set<number> }>({ suggestions: null, error: null, running: false, added: new Set() });
  const itemId = id ?? savedId;

  if (!open) return <button type="button" className={id ? 'link-btn' : 'btn'} onClick={() => { setV(start0); setError(null); setSavedId(null); setCheck({ suggestions: null, error: null, running: false, added: new Set() }); setOpen(true); }}>{label}</button>;

  const runCheck = (menuId: string | null, draft: MenuDraft) => {
    setCheck({ suggestions: null, error: null, running: true, added: new Set() });
    start(async () => {
      const r = await checkMissingParts({ menu_item_id: menuId ?? '', name: draft.name, parts: draft.parts.map((p) => ({ ref: p.ref, quantity: p.quantity, unit: p.unit })) });
      setCheck({ suggestions: r.ok ? r.suggestions : null, error: r.ok ? null : r.error, running: false, added: new Set() });
    });
  };
  const addSuggestion = (k: number, s: MissingSuggestion, withTypical: boolean) => {
    const part: Part = { ref: s.ref ?? '', quantity: withTypical && s.typical ? s.typical.amount : '', unit: (withTypical && s.typical ? s.typical.unit : '') as YieldUnit | '', note: '' };
    const parts = [...v.parts.filter((p) => p.ref || p.quantity), part];
    setV({ ...v, parts });
    setCheck({ ...check, added: new Set(check.added).add(k) });
    if (!s.ref) setNewIng({ part: parts.length - 1, name: s.what.replace(/\s*\(.*\)\s*$/, ''), dimension: 'mass' });
  };

  const setPart = (i: number, patch: Partial<Part>) => setV({ ...v, parts: v.parts.map((p, k) => (k === i ? { ...p, ...patch } : p)) });
  const pick = (i: number, ref: string) => {
    if (ref === '__new') { setNewIng({ part: i, name: '', dimension: 'mass' }); return; }
    const { portionOnly } = unitChoices(ref, recipes);
    setPart(i, { ref, unit: portionOnly ? 'portion' : v.parts[i].unit === 'portion' ? '' : v.parts[i].unit });
  };
  const used = v.parts.filter((p) => p.ref || p.quantity);
  const save = () => start(async () => {
    setError(null);
    const r = await saveMenuItem(itemId, {
      name: v.name, price: v.price, category: v.category, active: v.active, sales_category: v.sales_category ?? 'food',
      parts: used.map((p) => ({
        ingredient_id: p.ref.startsWith('i:') ? p.ref.slice(2) : '', sub_recipe_id: p.ref.startsWith('r:') ? p.ref.slice(2) : '',
        quantity: p.quantity, unit: p.unit as YieldUnit, note: p.note,
      })),
    }, loadedAt);
    if (!r.ok) { setError(r.error); return; }
    setLoadedAt(r.updatedAt ?? null);
    // A brand-new item: stay open once and check for commonly forgotten parts.
    if (!id && !savedId) { setSavedId(r.id); runCheck(r.id, v); return; }
    setOpen(false);
  });
  const createIng = () => newIng && start(async () => {
    const res = await createIngredient({ name: newIng.name, category: 'other', dimension: newIng.dimension });
    if (!res.ok) { setError(res.error); return; }
    setIngredients([...ingredients, { id: res.id, name: newIng.name.trim(), dimension: newIng.dimension }].sort((a, b) => a.name.localeCompare(b.name)));
    setPart(newIng.part, { ref: `i:${res.id}` });
    setNewIng(null);
  });
  const preps = recipes.filter((r) => r.isPrep);
  const dishes = recipes.filter((r) => !r.isPrep);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={id ? 'Edit menu item' : 'New menu item'}>
      <div className="modal modal-wide">
        <h2 className="h4">{id ? 'Edit menu item' : 'New menu item'}</h2>
        <div className="edit-grid">
          <label className="f wide"><span>Name on the menu</span><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={160} placeholder="e.g. Chicken sandwich" /></label>
          <label className="f"><span>Sell price ($)</span><input inputMode="decimal" value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} placeholder="e.g. 12.50" /></label>
          <label className="f"><span>Category (optional)</span><input value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })} maxLength={60} /></label>
          <label className="f"><span>Counts as</span>
            <select value={v.sales_category ?? 'food'} onChange={(e) => setV({ ...v, sales_category: e.target.value as 'food' | 'alcohol' })}>
              <option value="food">Food (incl. non-alcoholic drinks)</option>
              <option value="alcohol">Bar drink (not in food cost %)</option>
            </select>
          </label>
          <label className="check"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> On the menu now</label>
        </div>

        <h3 className="h4 parts-head">What goes into one order</h3>
        <p className="muted small">Add each ingredient or prep recipe and how much one order uses, e.g. 1 each brioche bun, 5 oz chicken breast, 1 fl oz burger sauce. Marinades and breading attached to an ingredient are added automatically.</p>
        <div className="parts">
          {v.parts.map((p, i) => {
            const { portionOnly, allowPortion } = unitChoices(p.ref, recipes);
            return (
              <div key={i} className="part-row">
                <label className="f ing"><span className="sr-only">Ingredient or recipe</span>
                  <select value={p.ref} onChange={(e) => pick(i, e.target.value)} aria-label={`Part ${i + 1}`}>
                    <option value="">Choose ingredient or recipe…</option>
                    <option value="__new">+ New ingredient…</option>
                    {ingredients.length > 0 && <optgroup label="Ingredients">{ingredients.map((g) => <option key={g.id} value={`i:${g.id}`}>{g.name}</option>)}</optgroup>}
                    {preps.length > 0 && <optgroup label="Prep recipes (sauces, doughs…)">{preps.map((r) => <option key={r.id} value={`r:${r.id}`}>{r.name}</option>)}</optgroup>}
                    {dishes.length > 0 && <optgroup label="Recipes">{dishes.map((r) => <option key={r.id} value={`r:${r.id}`}>{r.name}</option>)}</optgroup>}
                  </select>
                </label>
                <label className="f qty"><span className="sr-only">Amount</span>
                  <input inputMode="decimal" value={p.quantity} onChange={(e) => setPart(i, { quantity: e.target.value })} placeholder="Amount" aria-label={`Amount for part ${i + 1}`} />
                </label>
                <label className="f unit"><span className="sr-only">Unit</span>
                  <select value={p.unit} onChange={(e) => setPart(i, { unit: e.target.value as YieldUnit | '' })} aria-label={`Unit for part ${i + 1}`}>
                    <option value="">Unit…</option>
                    {allowPortion && <option value="portion">{UNIT_LABELS.portion}</option>}
                    {!portionOnly && GROUPS.map((g) => <optgroup key={g.label} label={g.label}>{g.units.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}</optgroup>)}
                  </select>
                </label>
                <button type="button" className="link-btn danger" onClick={() => setV({ ...v, parts: v.parts.filter((_, k) => k !== i) })} aria-label={`Remove part ${i + 1}`}>Remove</button>
              </div>
            );
          })}
          <button type="button" className="link-btn add-line" onClick={() => setV({ ...v, parts: [...v.parts, { ...EMPTY_PART }] })}>+ Add a part</button>
        </div>

        {(check.running || check.suggestions || check.error) && (
          <div className="ai-check" aria-live="polite">
            {savedId && !id && <p className="small"><strong>Saved.</strong> Add anything below that applies, then Save again, or press Done.</p>}
            {check.running && <p className="small muted">Looking for commonly forgotten parts…</p>}
            {check.error && <p className="small warn-text">{check.error}</p>}
            {check.suggestions && (check.suggestions.length === 0 ? <p className="small">Nothing obvious is missing.</p> : (
              <>
                <p className="small"><strong>Commonly part of this dish but not added:</strong> (suggestions only; add what applies)</p>
                <ul>{check.suggestions.map((s, k) => (
                  <li key={k} className="small">
                    <strong>{s.what}</strong>{!s.ref && <span className="muted"> · not in your ingredients yet</span>} <span className="muted">· {s.why}</span>{' '}
                    {check.added.has(k) ? <span className="muted">Added</span> : s.attach && s.ref?.startsWith('r:') ? (
                      <a className="inline-link" href={`/recipes/${s.ref.slice(2)}#attach-h`}>Attach it to an ingredient</a>
                    ) : (
                      <>
                        <button type="button" className="link-btn" onClick={() => addSuggestion(k, s, false)}>Add</button>
                        {s.typical && <> · <button type="button" className="link-btn" onClick={() => addSuggestion(k, s, true)}>Add with typical {s.typical.amount} {s.typical.unit} (estimate)</button></>}
                      </>
                    )}
                  </li>
                ))}</ul>
              </>
            ))}
          </div>
        )}

        {error && <p className="form-status err" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-sm" onClick={save} disabled={pending}>{pending && !check.running ? 'Saving…' : 'Save'}</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)} disabled={pending}>{savedId ? 'Done' : 'Cancel'}</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => runCheck(itemId, v)} disabled={pending || !v.name.trim()}>Check for missing items</button>
          {id && canDelete && <button type="button" className="link-btn danger push-right" disabled={pending}
            onClick={() => { if (confirm('Delete this menu item for good? Its parts list, fryer settings and POS matches go with it; past P&L weeks keep their numbers.\n\nIf it\'s only off the menu for now, cancel and untick “On the menu now” instead.')) start(async () => { const r = await deleteMenuItem(id); if (!r.ok) setError(r.error); else setOpen(false); }); }}>Delete</button>}
        </div>

        {newIng && (
          <div className="inline-panel" role="group" aria-label="New ingredient">
            <h3 className="h4">New ingredient</h3>
            <div className="edit-grid">
              <label className="f wide"><span>Name</span><input value={newIng.name} onChange={(e) => setNewIng({ ...newIng, name: e.target.value })} maxLength={120} autoFocus /></label>
              <label className="f"><span>Measured by</span>
                <select value={newIng.dimension} onChange={(e) => setNewIng({ ...newIng, dimension: e.target.value as PartIngredient['dimension'] })}>
                  <option value="mass">Weight</option><option value="volume">Volume</option><option value="count">Count</option>
                </select>
              </label>
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-sm" onClick={createIng} disabled={pending || !newIng.name.trim()}>Create</button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setNewIng(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { deleteMenuItem, saveMenuItem, type MenuInput } from './actions';
import { UNIT_LABELS, type YieldUnit } from '@/core/costing';

type RecipeOpt = { id: string; name: string; yieldUnit: string };
type Draft = Required<Omit<MenuInput, 'serving_unit'>> & { serving_unit: YieldUnit };

export function MenuItemForm({ id, initial, recipes, label = 'Edit', canDelete = false }: {
  id: string | null; initial?: Partial<Draft>; recipes: RecipeOpt[]; label?: string; canDelete?: boolean;
}) {
  const start0: Draft = { name: '', price: '', recipe_id: '', serving_qty: '1', serving_unit: 'portion', category: '', active: true, ...initial };
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<Draft>(start0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const recipe = recipes.find((r) => r.id === v.recipe_id);
  const servingUnits: YieldUnit[] = !recipe || recipe.yieldUnit === 'portion' ? ['portion'] : (['g', 'kg', 'oz', 'lb', 'ml', 'l', 'tsp', 'tbsp', 'fl oz', 'cup', 'pt', 'qt', 'gal', 'ea', 'dozen'] as YieldUnit[]);

  if (!open) return <button type="button" className={id ? 'link-btn' : 'btn'} onClick={() => { setV(start0); setOpen(true); }}>{label}</button>;
  const save = () => start(async () => {
    setError(null);
    const r = await saveMenuItem(id, v);
    if (!r.ok) setError(r.error); else setOpen(false);
  });
  const pickRecipe = (rid: string) => {
    const rec = recipes.find((r) => r.id === rid);
    setV({ ...v, recipe_id: rid, name: v.name || rec?.name || '', serving_unit: !rec || rec.yieldUnit === 'portion' ? 'portion' : (rec.yieldUnit as YieldUnit) });
  };
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={id ? 'Edit menu item' : 'New menu item'}>
      <div className="modal">
        <h2 className="h4">{id ? 'Edit menu item' : 'New menu item'}</h2>
        <div className="edit-grid">
          <label className="f wide"><span>Recipe</span>
            <select value={v.recipe_id} onChange={(e) => pickRecipe(e.target.value)}>
              <option value="">No recipe yet</option>
              {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label className="f wide"><span>Name on the menu</span><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={160} /></label>
          <label className="f"><span>Sell price ($)</span><input inputMode="decimal" value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} placeholder="e.g. 12.50" /></label>
          <label className="f"><span>Serving</span><input inputMode="decimal" value={v.serving_qty} onChange={(e) => setV({ ...v, serving_qty: e.target.value })} /></label>
          <label className="f"><span>Serving unit</span>
            <select value={v.serving_unit} onChange={(e) => setV({ ...v, serving_unit: e.target.value as YieldUnit })}>
              {servingUnits.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}
            </select>
          </label>
          <label className="f"><span>Category (optional)</span><input value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })} maxLength={60} /></label>
          <label className="check"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> On the menu now</label>
        </div>
        <p className="muted small">Serving = how much of the recipe one sale uses. For a recipe that makes portions, that’s usually 1 portion.</p>
        {error && <p className="form-status err" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-sm" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
          {id && canDelete && <button type="button" className="link-btn danger push-right" disabled={pending}
            onClick={() => { if (confirm('Remove this menu item? Past P&L weeks keep their numbers.')) start(async () => { const r = await deleteMenuItem(id); if (!r.ok) setError(r.error); else setOpen(false); }); }}>Delete</button>}
        </div>
      </div>
    </div>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { deleteEquipment, logOilChange, removeOilChange, saveEquipment, saveFryer, type FryerInput, type OtherInput } from './actions';
import { createIngredient } from '../ingredients/actions';
import { EQUIPMENT_KIND_LABELS, OIL_TYPES, type OilType } from '@/core/fryer';
import { RECIPE_UNITS, UNIT_LABELS, type RecipeUnit } from '@/core/costing';

type Opt = { id: string; name: string };
type FriedUnit = 'oz' | 'lb' | 'g' | 'kg';
export type FryerDraft = Omit<FryerInput, 'items'> & { items: { menu_item_id: string; fried_qty: string; fried_unit: FriedUnit }[] };
export type OtherDraft = Omit<OtherInput, 'usage'> & { usage: { ingredient_id: string; quantity: string; unit: RecipeUnit | '' }[] };

const KIND_LABELS = EQUIPMENT_KIND_LABELS;

export function OilChangedButton({ equipmentId, name }: { equipmentId: string; name: string }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="oil-btn">
      <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => {
        const r = await logOilChange(equipmentId);
        setMsg(r.ok ? `Logged ${new Date(r.at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : r.error);
      })} aria-label={`Oil changed in ${name}`}>{pending ? 'Logging…' : 'Oil changed'}</button>
      {msg && <span className="small muted" role="status"> {msg}</span>}
    </span>
  );
}

export function RemoveChange({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return <button type="button" className="link-btn danger" disabled={pending} onClick={() => { if (confirm('Remove this logged oil change?')) start(async () => { await removeOilChange(id); }); }}>Remove</button>;
}

export function FryerForm({ id, initial, locations, oils: initialOils, menuItems, friedSuggest, label }: {
  id: string | null; initial: FryerDraft; locations: Opt[]; oils: Opt[]; menuItems: Opt[];
  friedSuggest: Record<string, { qty: string; unit: FriedUnit }>; label: string;
}) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<FryerDraft>(initial);
  const [oils, setOils] = useState(initialOils);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <button type="button" className={id ? 'link-btn' : 'btn'} onClick={() => { setV(initial); setError(null); setOpen(true); }}>{label}</button>;

  const setItem = (i: number, patch: Partial<FryerDraft['items'][number]>) => setV({ ...v, items: v.items.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
  const pickItem = (i: number, menuId: string) => {
    const s = friedSuggest[menuId];
    setItem(i, { menu_item_id: menuId, ...(s && !v.items[i].fried_qty ? { fried_qty: s.qty, fried_unit: s.unit } : {}) });
  };
  const save = () => start(async () => {
    setError(null);
    const r = await saveFryer(id, { ...v, items: v.items.filter((x) => x.menu_item_id || x.fried_qty) });
    if (!r.ok) setError(r.error); else setOpen(false);
  });
  const createOil = () => start(async () => {
    // Fryer oil is usually sold and sized by weight (35 lb jugs, 35 lb fryers); volume converts via the oil type.
    const r = await createIngredient({ name: 'Fryer oil', category: 'dry_goods', dimension: 'mass' });
    if (!r.ok) { setError(r.error); return; }
    setOils([...oils, { id: r.id, name: 'Fryer oil' }]);
    setV({ ...v, oil_ingredient_id: r.id });
  });

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={id ? 'Edit fryer' : 'New fryer'}>
      <div className="modal modal-wide">
        <h2 className="h4">{id ? 'Edit fryer' : 'Add a fryer'}</h2>
        <div className="edit-grid">
          <label className="f"><span>Name</span><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={80} placeholder="e.g. Fryer 1 (chicken)" /></label>
          {locations.length > 1 && (
            <label className="f"><span>Location</span>
              <select value={v.location_id} onChange={(e) => setV({ ...v, location_id: e.target.value })}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
            </label>
          )}
          <label className="f"><span>Holds this much oil</span><input inputMode="decimal" value={v.capacity_qty} onChange={(e) => setV({ ...v, capacity_qty: e.target.value })} placeholder="e.g. 35" /></label>
          <label className="f"><span>Unit</span>
            <select value={v.capacity_unit} onChange={(e) => setV({ ...v, capacity_unit: e.target.value as FryerDraft['capacity_unit'] })}>
              <option value="lb">lb</option><option value="kg">kg</option><option value="qt">quarts</option><option value="gal">gallons</option><option value="l">litres</option>
            </select>
          </label>
          <label className="f"><span>Oil type</span>
            <select value={v.oil_type} onChange={(e) => setV({ ...v, oil_type: e.target.value as OilType })}>
              {(Object.keys(OIL_TYPES) as OilType[]).map((k) => <option key={k} value={k}>{OIL_TYPES[k].label}</option>)}
            </select>
          </label>
          <label className="f wide"><span>Oil you buy for it (price comes from your invoices)</span>
            <select value={v.oil_ingredient_id} onChange={(e) => setV({ ...v, oil_ingredient_id: e.target.value })}>
              <option value="">Choose…</option>
              {oils.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
        </div>
        {!oils.some((o) => /fry|fryer/i.test(o.name)) && (
          <p className="small muted">Tip: keep a separate “Fryer oil” ingredient, so oil used in dressings isn’t counted as fryer oil. <button type="button" className="link-btn" onClick={createOil} disabled={pending}>Create “Fryer oil”</button></p>
        )}
        <fieldset className="f mode">
          <legend>How do you track oil changes?</legend>
          <div className="choice-row">
            <label className="choice"><input type="radio" name="tracking" checked={v.tracking === 'schedule'} onChange={() => setV({ ...v, tracking: 'schedule' })} />
              <span>Fixed schedule: every <input className="inline-num" inputMode="decimal" value={v.change_every_days} onChange={(e) => setV({ ...v, change_every_days: e.target.value, tracking: 'schedule' })} aria-label="Days between oil changes" /> days</span></label>
            <label className="choice"><input type="radio" name="tracking" checked={v.tracking === 'log'} onChange={() => setV({ ...v, tracking: 'log' })} />
              <span>Log each change: staff tap “Oil changed”</span></label>
          </div>
        </fieldset>

        <h3 className="h4 parts-head">What gets fried in it</h3>
        <p className="muted small">Each menu item fried here and how much of it goes in the oil per order (by weight). Shared oil is split by weight fried.</p>
        <div className="parts">
          {v.items.map((it, i) => (
            <div key={i} className="part-row">
              <label className="f ing"><span className="sr-only">Menu item</span>
                <select value={it.menu_item_id} onChange={(e) => pickItem(i, e.target.value)} aria-label={`Fried item ${i + 1}`}>
                  <option value="">Choose menu item…</option>
                  {menuItems.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
              <label className="f qty"><span className="sr-only">Amount fried</span><input inputMode="decimal" value={it.fried_qty} onChange={(e) => setItem(i, { fried_qty: e.target.value })} placeholder="Amount" aria-label={`Amount fried for item ${i + 1}`} /></label>
              <label className="f unit"><span className="sr-only">Unit</span>
                <select value={it.fried_unit} onChange={(e) => setItem(i, { fried_unit: e.target.value as FriedUnit })} aria-label={`Unit for item ${i + 1}`}>
                  <option value="oz">oz</option><option value="lb">lb</option><option value="g">g</option><option value="kg">kg</option>
                </select>
              </label>
              <button type="button" className="link-btn danger" onClick={() => setV({ ...v, items: v.items.filter((_, k) => k !== i) })}>Remove</button>
            </div>
          ))}
          <button type="button" className="link-btn add-line" onClick={() => setV({ ...v, items: [...v.items, { menu_item_id: '', fried_qty: '', fried_unit: 'oz' }] })}>+ Add a fried item</button>
        </div>
        {error && <p className="form-status err" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-sm" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Save fryer'}</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</button>
          {id && <button type="button" className="link-btn danger push-right" disabled={pending} onClick={() => { if (confirm('Remove this fryer and its oil change log?')) start(async () => { const r = await deleteEquipment(id); if (!r.ok) setError(r.error); else setOpen(false); }); }}>Remove fryer</button>}
        </div>
      </div>
    </div>
  );
}

export function OtherEquipmentForm({ id, initial, locations, ingredients, label }: {
  id: string | null; initial: OtherDraft; locations: Opt[]; ingredients: Opt[]; label: string;
}) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<OtherDraft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <button type="button" className={id ? 'link-btn' : 'btn btn-ghost'} onClick={() => { setV(initial); setError(null); setOpen(true); }}>{label}</button>;
  const setU = (i: number, patch: Partial<OtherDraft['usage'][number]>) => setV({ ...v, usage: v.usage.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
  const save = () => start(async () => {
    setError(null);
    const r = await saveEquipment(id, { ...v, usage: v.usage.filter((u) => u.ingredient_id || u.quantity).map((u) => ({ ...u, unit: u.unit as RecipeUnit })) });
    if (!r.ok) setError(r.error); else setOpen(false);
  });
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={id ? 'Edit equipment' : 'New equipment'}>
      <div className="modal modal-wide">
        <h2 className="h4">{id ? 'Edit equipment' : 'Add equipment'}</h2>
        <div className="edit-grid">
          <label className="f"><span>Type</span>
            <select value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as OtherDraft['kind'] })}>
              {(Object.keys(KIND_LABELS) as (keyof typeof KIND_LABELS)[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
            </select>
          </label>
          <label className="f"><span>Name</span><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={80} placeholder="e.g. Flat-top" /></label>
          {locations.length > 1 && (
            <label className="f"><span>Location</span>
              <select value={v.location_id} onChange={(e) => setV({ ...v, location_id: e.target.value })}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
            </label>
          )}
        </div>
        <h3 className="h4 parts-head">What it uses up each week</h3>
        <p className="muted small">Food that goes into the equipment rather than into a dish, e.g. 3 lb butter a week on the flat-top, or pan spray on the grill. Counted in the weekly P&amp;L at that week’s price.</p>
        <div className="parts">
          {v.usage.map((u, i) => (
            <div key={i} className="part-row">
              <label className="f ing"><span className="sr-only">Ingredient</span>
                <select value={u.ingredient_id} onChange={(e) => setU(i, { ingredient_id: e.target.value })} aria-label={`Ingredient ${i + 1}`}>
                  <option value="">Choose ingredient…</option>
                  {ingredients.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </label>
              <label className="f qty"><span className="sr-only">Amount per week</span><input inputMode="decimal" value={u.quantity} onChange={(e) => setU(i, { quantity: e.target.value })} placeholder="Per week" aria-label={`Amount per week ${i + 1}`} /></label>
              <label className="f unit"><span className="sr-only">Unit</span>
                <select value={u.unit} onChange={(e) => setU(i, { unit: e.target.value as RecipeUnit | '' })} aria-label={`Unit ${i + 1}`}>
                  <option value="">Unit…</option>{RECIPE_UNITS.map((x) => <option key={x} value={x}>{UNIT_LABELS[x]}</option>)}
                </select>
              </label>
              <button type="button" className="link-btn danger" onClick={() => setV({ ...v, usage: v.usage.filter((_, k) => k !== i) })}>Remove</button>
            </div>
          ))}
          <button type="button" className="link-btn add-line" onClick={() => setV({ ...v, usage: [...v.usage, { ingredient_id: '', quantity: '', unit: '' }] })}>+ Add something it uses</button>
        </div>
        {error && <p className="form-status err" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-sm" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</button>
          {id && <button type="button" className="link-btn danger push-right" disabled={pending} onClick={() => { if (confirm('Remove this equipment and what it uses?')) start(async () => { const r = await deleteEquipment(id); if (!r.ok) setError(r.error); else setOpen(false); }); }}>Remove</button>}
        </div>
      </div>
    </div>
  );
}

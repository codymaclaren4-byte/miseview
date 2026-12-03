'use client';

import { useMemo, useState, useTransition } from 'react';
import { addStockOut, removeStockOut } from './actions';
import { STOCK_OUT_REASONS, type StockOutReason } from '@/core/stockout';

export type OutIngredient = { id: string; name: string; dimension: 'mass' | 'volume' | 'count'; hasPrice: boolean; pack: string | null };
type Unit = 'pack' | 'lb' | 'oz' | 'kg' | 'g' | 'gal' | 'qt' | 'pt' | 'cup' | 'fl oz' | 'l' | 'ml' | 'ea' | 'dozen';

const UNITS: Record<OutIngredient['dimension'], { v: Unit; label: string }[]> = {
  mass: [{ v: 'lb', label: 'lb' }, { v: 'oz', label: 'oz' }, { v: 'kg', label: 'kg' }, { v: 'g', label: 'g' }],
  volume: [{ v: 'gal', label: 'gallons' }, { v: 'qt', label: 'quarts' }, { v: 'l', label: 'litres' }, { v: 'fl oz', label: 'fl oz' }, { v: 'ml', label: 'ml' }],
  count: [{ v: 'ea', label: 'each' }, { v: 'dozen', label: 'dozen' }],
};

export function StockOutForm({ ingredients, locations, today }: { ingredients: OutIngredient[]; locations: { id: string; name: string }[]; today: string }) {
  const [v, setV] = useState({ date: today, locationId: locations[0]?.id ?? '', ingredientId: '', quantity: '', unit: 'pack' as Unit, reason: 'sold' as StockOutReason, note: '', received: '', value: '', weeks: 1 });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const ing = useMemo(() => ingredients.find((i) => i.id === v.ingredientId), [ingredients, v.ingredientId]);
  const units = ing ? [...(ing.pack ? [{ v: 'pack' as Unit, label: `cases/packs (${ing.pack})` }] : []), ...UNITS[ing.dimension]] : [];

  const pick = (id: string) => {
    const next = ingredients.find((i) => i.id === id);
    setV({ ...v, ingredientId: id, unit: next?.pack ? 'pack' : next ? UNITS[next.dimension][0].v : 'pack', value: '' });
    setMsg(null);
  };
  const submit = () => start(async () => {
    setMsg(null);
    const r = await addStockOut(v);
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setMsg({ ok: true, text: r.added === 1 ? 'Saved. It’s taken out of food cost for that week.' : `Saved ${r.added} entries, one a week. Remove any week that doesn’t happen.` });
    setV({ ...v, quantity: '', note: v.note, received: '', value: '', weeks: 1 });
  });

  return (
    <section className="equip-card" aria-labelledby="out-new-h">
      <h2 id="out-new-h" className="h4">Record stock going out</h2>
      <div className="edit-grid">
        <label className="f wide"><span>What went out</span>
          <select value={v.ingredientId} onChange={(e) => pick(e.target.value)}>
            <option value="">Choose an item…</option>
            {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}{i.hasPrice ? '' : ' (no invoice price yet)'}</option>)}
          </select>
        </label>
        <label className="f"><span>How much</span><input inputMode="decimal" value={v.quantity} onChange={(e) => setV({ ...v, quantity: e.target.value })} placeholder="e.g. 2" disabled={!ing} /></label>
        <label className="f"><span>Unit</span>
          <select value={v.unit} onChange={(e) => setV({ ...v, unit: e.target.value as Unit })} disabled={!ing}>
            {units.map((u) => <option key={u.v} value={u.v}>{u.label}</option>)}
          </select>
        </label>
        <label className="f"><span>Date</span><input type="date" value={v.date} max={addDaysIso(today, 7)} onChange={(e) => setV({ ...v, date: e.target.value })} /></label>
        {locations.length > 1 && (
          <label className="f"><span>From location</span>
            <select value={v.locationId} onChange={(e) => setV({ ...v, locationId: e.target.value })}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
          </label>
        )}
        <label className="f"><span>Why</span>
          <select value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value as StockOutReason })}>
            {(Object.keys(STOCK_OUT_REASONS) as StockOutReason[]).map((k) => <option key={k} value={k}>{STOCK_OUT_REASONS[k]}</option>)}
          </select>
        </label>
        <label className="f"><span>Who it went to (optional)</span><input value={v.note} maxLength={200} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="e.g. Taco truck" /></label>
        <label className="f"><span>What they paid you (optional)</span><input inputMode="decimal" value={v.received} onChange={(e) => setV({ ...v, received: e.target.value })} placeholder="$" /></label>
        {ing && !ing.hasPrice && (
          <label className="f"><span>What it cost you</span><input inputMode="decimal" value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} placeholder="$" />
            <span className="hint">No invoice price for this item yet. Leave empty to add it later; it won’t be taken off until it has a price.</span></label>
        )}
        <label className="f"><span>How often</span>
          <select value={v.weeks} onChange={(e) => setV({ ...v, weeks: Number(e.target.value) })}>
            <option value={1}>Just this once</option>
            {[4, 8, 12].map((n) => <option key={n} value={n}>Every week for {n} weeks</option>)}
          </select>
        </label>
      </div>
      <p className="muted small">It’s taken out of food purchases at what you paid for it (your latest invoice price on that date), so your food cost only counts what your own kitchen used. What they paid you is kept for your records and isn’t counted as food sales.</p>
      <div><button type="button" className="btn" disabled={pending || !ing || !v.quantity.trim()} onClick={submit}>{pending ? 'Saving…' : 'Save'}</button></div>
      {msg && <p className={msg.ok ? 'notice ok' : 'err-msg'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </section>
  );
}

export function RemoveOut({ id }: { id: string }) {
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!confirm) return <button type="button" className="link-btn small" onClick={() => setConfirm(true)}>Remove</button>;
  return (
    <span className="small">
      <button type="button" className="link-btn small danger" disabled={pending} onClick={() => start(async () => { const r = await removeStockOut(id); if (!r.ok) setErr(r.error); })}>{pending ? 'Removing…' : 'Yes, remove'}</button>{' '}
      <button type="button" className="link-btn small" onClick={() => setConfirm(false)}>Keep</button>
      {err && <span className="err-msg" role="alert"> {err}</span>}
    </span>
  );
}

function addDaysIso(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

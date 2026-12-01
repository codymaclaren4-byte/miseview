'use client';

import { useState, useTransition } from 'react';
import { deleteInventoryCount, saveInventoryCount } from './actions';

export type CountRow = { id: string; location: string; date: string; dateText: string; valueText: string; note: string | null };

/** Enter the food inventory value counted on the shelves (e.g. Sunday night). */
export function InventoryCountForm({ locations, defaultDate }: { locations: { id: string; name: string }[]; defaultDate: string }) {
  const [locationId, setLocationId] = useState(locations.length === 1 ? locations[0].id : '');
  const [date, setDate] = useState(defaultDate);
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const r = await saveInventoryCount({ location_id: locationId, count_date: date, food_value: value });
    setMsg(r.ok ? { ok: true, text: 'Count saved.' } : { ok: false, text: r.error ?? 'Could not save.' });
    if (r.ok) setValue('');
  });
  return (
    <div className="inline-edit wrap">
      {locations.length > 1 && (
        <select aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
          <option value="">Location…</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      )}
      <label className="sr-only" htmlFor="count-date">Date counted</label>
      <input id="count-date" className="w-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      <label className="sr-only" htmlFor="count-value">Food inventory value ($)</label>
      <input id="count-value" className="w-money" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Food on hand, $ e.g. 4250" />
      <button type="button" className="btn btn-sm" disabled={pending || !value || !locationId || !date} onClick={save}>{pending ? 'Saving…' : 'Save count'}</button>
      {msg && <span className={msg.ok ? 'ok-msg' : 'err-msg'} role="status">{msg.text}</span>}
    </div>
  );
}

export function RemoveCount({ id }: { id: string }) {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button type="button" className="link-btn danger small-gap" disabled={pending}
        onClick={() => { if (confirm('Remove this inventory count?')) start(async () => { const r = await deleteInventoryCount(id); setErr(r.ok ? null : r.error ?? 'Could not remove it.'); }); }}>Remove</button>
      {err && <span className="err-msg"> {err}</span>}
    </>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { addLocation, setLocationOpen, updateLocation } from './actions';

type Tz = { id: string; label: string };
type Msg = { ok: boolean; text: string } | null;
const Status = ({ msg }: { msg: Msg }) => (msg ? <span className={msg.ok ? 'ok-msg' : 'err-msg'} role="status">{msg.text}</span> : null);

function Fields({ v, set, timezones }: { v: { name: string; address: string; timezone: string }; set: (v: { name: string; address: string; timezone: string }) => void; timezones: readonly Tz[] }) {
  return (
    <div className="edit-grid">
      <label className="f"><span>Name</span><input value={v.name} maxLength={120} onChange={(e) => set({ ...v, name: e.target.value })} placeholder="e.g. Downtown" /></label>
      <label className="f"><span>Address (optional)</span><input value={v.address} maxLength={300} onChange={(e) => set({ ...v, address: e.target.value })} /></label>
      <label className="f"><span>Time zone</span>
        <select value={v.timezone} onChange={(e) => set({ ...v, timezone: e.target.value })}>{timezones.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
      </label>
    </div>
  );
}

export function AddLocation({ timezones, defaultTz, priceNote }: { timezones: readonly Tz[]; defaultTz: string; priceNote: string }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ name: '', address: '', timezone: defaultTz });
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  if (!open) return <button type="button" className="btn" onClick={() => setOpen(true)}>Add a location</button>;
  return (
    <div className="edit-panel plain">
      <Fields v={v} set={setV} timezones={timezones} />
      {priceNote && <p className="small muted">{priceNote}</p>}
      <div className="form-actions">
        <button type="button" className="btn" disabled={pending || !v.name.trim()} onClick={() => start(async () => {
          const r = await addLocation(v);
          if (r.ok) { setV({ name: '', address: '', timezone: defaultTz }); setOpen(false); }
          setMsg(r.ok ? { ok: true, text: r.message ?? 'Added.' } : { ok: false, text: r.error });
        })}>{pending ? 'Adding…' : 'Add location'}</button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
        <Status msg={msg} />
      </div>
    </div>
  );
}

export function LocationRow({ loc, timezones, canEdit, isOwner }: { loc: { id: string; name: string; address: string | null; timezone: string | null; active: boolean }; timezones: readonly Tz[]; canEdit: boolean; isOwner: boolean }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState({ name: loc.name, address: loc.address ?? '', timezone: loc.timezone ?? timezones[0].id });
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <tr className={loc.active ? '' : 'muted-row'}>
      <td>
        {editing ? <Fields v={v} set={setV} timezones={timezones} /> : <><strong>{loc.name}</strong>{!loc.active && <span className="tag small-gap">Closed</span>}{loc.address && <div className="muted small">{loc.address}</div>}</>}
      </td>
      <td className="small">{timezones.find((t) => t.id === loc.timezone)?.label ?? '—'}</td>
      <td className="actions">
        <span className="inline-edit wrap">
          {canEdit && (editing
            ? <><button type="button" className="btn btn-sm" disabled={pending || !v.name.trim()} onClick={() => start(async () => { const r = await updateLocation(loc.id, v); setMsg(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: r.error }); if (r.ok) setEditing(false); })}>Save</button>
                <button type="button" className="link-btn" onClick={() => setEditing(false)}>Cancel</button></>
            : <button type="button" className="link-btn" onClick={() => setEditing(true)}>Edit</button>)}
          {isOwner && !editing && (
            <button type="button" className="link-btn" disabled={pending} onClick={() => {
              if (!loc.active || confirm(`Close ${loc.name}? Its history stays. It stops being billed and stops receiving POS sales.`)) {
                start(async () => { const r = await setLocationOpen(loc.id, !loc.active); setMsg(r.ok ? { ok: true, text: r.message ?? 'Done.' } : { ok: false, text: r.error }); });
              }
            }}>{loc.active ? 'Close' : 'Reopen'}</button>
          )}
          <Status msg={msg} />
        </span>
      </td>
    </tr>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { deleteMyLogin, deleteRestaurant, setRecapEmail } from './actions';

export function DeleteRestaurant({ name }: { name: string }) {
  const [v, setV] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="danger-zone">
      <p className="small">This <strong>permanently</strong> deletes {name}: invoices and their files, recipes, menu, sales, P&amp;L history and team access. Billing is cancelled first, straight away (time already paid for isn’t refunded). It can’t be undone; download your data first if you might need it.</p>
      <label className="f small"><span>Type <strong>{name}</strong> to confirm</span><input value={v} onChange={(e) => setV(e.target.value)} autoComplete="off" /></label>
      <button type="button" className="btn danger" disabled={pending || v.trim() !== name.trim()} onClick={() => start(async () => { const r = await deleteRestaurant(v); if (r && !r.ok) setErr(r.error); })}>{pending ? 'Deleting…' : 'Delete restaurant permanently'}</button>
      {err && <p className="err-msg" role="alert">{err}</p>}
    </div>
  );
}

export function DeleteLogin() {
  const [v, setV] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="danger-zone">
      <p className="small">Deletes your login and personal details. Restaurants you belong to keep the work you did there. If you’re the only owner of a restaurant, delete that restaurant first.</p>
      <label className="f small"><span>Type <strong>DELETE</strong> to confirm</span><input value={v} onChange={(e) => setV(e.target.value)} autoComplete="off" /></label>
      <button type="button" className="btn danger" disabled={pending || v.trim().toUpperCase() !== 'DELETE'} onClick={() => start(async () => { const r = await deleteMyLogin(v); if (r && !r.ok) setErr(r.error); })}>{pending ? 'Deleting…' : 'Delete my login'}</button>
      {err && <p className="err-msg" role="alert">{err}</p>}
    </div>
  );
}

export function RecapEmailToggle({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <label className="check small">
        <input type="checkbox" checked={on} disabled={pending} onChange={(e) => {
          const next = e.target.checked; setOn(next); setErr(null);
          start(async () => { const r = await setRecapEmail(next); if (r && !r.ok) { setOn(!next); setErr(r.error); } });
        }} />
        <span>Email me the weekly recap every Monday morning</span>
      </label>
      {err && <p className="err-msg" role="alert">{err}</p>}
    </div>
  );
}

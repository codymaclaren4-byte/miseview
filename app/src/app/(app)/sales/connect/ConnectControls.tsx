'use client';

import { useState, useTransition } from 'react';
import { disconnectSquare, linkSquareLocation, requestIntegration, setAutoMenuPrices, startSquareConnect, syncSquareNow } from './actions';

type Msg = { ok: boolean; text: string } | null;
const Status = ({ msg }: { msg: Msg }) => (msg ? <span className={msg.ok ? 'ok-msg' : 'err-msg'} role="status">{msg.text}</span> : null);

export function ConnectSquare({ label = 'Connect Square' }: { label?: string }) {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <div className="inline-edit wrap">
      <button type="button" className="btn btn-sm" disabled={pending}
        onClick={() => start(async () => { const r = await startSquareConnect(); if (r && !r.ok) setMsg({ ok: false, text: r.error }); })}>
        {pending ? 'Opening Square…' : label}
      </button>
      <Status msg={msg} />
    </div>
  );
}

export function SyncNow() {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <div className="inline-edit wrap">
      <button type="button" className="btn btn-sm" disabled={pending}
        onClick={() => start(async () => { const r = await syncSquareNow(); setMsg(r.ok ? { ok: true, text: r.message ?? 'Synced.' } : { ok: false, text: r.error }); })}>
        {pending ? 'Syncing… (can take a minute)' : 'Sync now'}
      </button>
      <Status msg={msg} />
    </div>
  );
}

export function Disconnect() {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button type="button" className="link-btn danger" disabled={pending}
        onClick={() => { if (confirm('Disconnect Square? MiseView stops receiving new sales. Sales already imported stay.')) start(async () => { const r = await disconnectSquare(); setMsg(r.ok ? null : { ok: false, text: r.error }); }); }}>
        Disconnect Square
      </button>
      <Status msg={msg} />
    </>
  );
}

export function LocationLink({ locationId, value, options }: { locationId: string; value: string; options: { id: string; name: string }[] }) {
  const [v, setV] = useState(value);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-edit">
      <select aria-label="Square location" value={v} disabled={pending}
        onChange={(e) => { const next = e.target.value; const prev = v; setV(next); start(async () => {
          const r = await linkSquareLocation(locationId, next || null);
          if (!r.ok) { setV(prev); setMsg({ ok: false, text: r.error }); } else setMsg({ ok: true, text: next ? 'Linked. Sales will sync next.' : 'Unlinked.' });
        }); }}>
        <option value="">Not linked</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
      <Status msg={msg} />
    </span>
  );
}

export function RequestIntegration({ provider, requested }: { provider: string; requested: boolean }) {
  const [done, setDone] = useState(requested);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (done) return <span className="ok-msg small">Thanks — we’ll let you know when it’s ready.</span>;
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" disabled={pending}
        onClick={() => start(async () => { const r = await requestIntegration(provider); if (r.ok) setDone(true); else setErr(r.error); })}>
        I use this — let me know
      </button>
      {err && <span className="err-msg">{err}</span>}
    </>
  );
}

export function AutoPrices({ on }: { on: boolean }) {
  const [v, setV] = useState(on);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <label className="check small">
      <input type="checkbox" checked={v} disabled={pending}
        onChange={(e) => { const next = e.target.checked; setV(next); start(async () => { const r = await setAutoMenuPrices(next); if (!r.ok) { setV(!next); setMsg({ ok: false, text: r.error }); } else setMsg(null); }); }} />
      <span>Keep menu prices the same as Square (checked daily; items whose price differs by location are left alone)</span>
      <Status msg={msg} />
    </label>
  );
}

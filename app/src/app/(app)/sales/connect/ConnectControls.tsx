'use client';

import { useState, useTransition } from 'react';
import { disconnectPos, linkLocation, requestIntegration, saveToastKey, setAutoMenuPrices, startSquareConnect, syncNow } from './actions';

type Provider = 'square' | 'toast';
type Msg = { ok: boolean; text: string } | null;
const Status = ({ msg }: { msg: Msg }) => (msg ? <span className={msg.ok ? 'ok-msg' : 'err-msg'} role="status">{msg.text}</span> : null);
const NAME: Record<Provider, string> = { square: 'Square', toast: 'Toast' };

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

/** Toast: paste the Standard API access key (API access URL, client ID, client secret). */
export function ToastKeyForm({ replacing = false }: { replacing?: boolean }) {
  const [v, setV] = useState({ host: '', clientId: '', clientSecret: '' });
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <form className="key-form" onSubmit={(e) => { e.preventDefault(); start(async () => {
      const r = await saveToastKey(v);
      if (r.ok) { setV({ host: '', clientId: '', clientSecret: '' }); setMsg({ ok: true, text: r.message ?? 'Saved.' }); } else setMsg({ ok: false, text: r.error });
    }); }}>
      <label className="f small"><span>API access URL</span>
        <input value={v.host} onChange={set('host')} placeholder="https://…toasttab.com" autoComplete="off" spellCheck={false} required /></label>
      <label className="f small"><span>Client ID</span>
        <input value={v.clientId} onChange={set('clientId')} autoComplete="off" spellCheck={false} required /></label>
      <label className="f small"><span>Client secret</span>
        <input type="password" value={v.clientSecret} onChange={set('clientSecret')} autoComplete="new-password" spellCheck={false} required /></label>
      <div className="inline-edit wrap">
        <button type="submit" className="btn btn-sm" disabled={pending || !v.host || !v.clientId || !v.clientSecret}>{pending ? 'Checking with Toast…' : replacing ? 'Replace key' : 'Connect Toast'}</button>
        <Status msg={msg} />
      </div>
      <p className="fine">MiseView checks the key with Toast, then stores it encrypted. Nobody at MiseView can see your secret, and it’s never shown again.</p>
    </form>
  );
}

export function SyncNow() {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <div className="inline-edit wrap">
      <button type="button" className="btn btn-sm" disabled={pending}
        onClick={() => start(async () => { const r = await syncNow(); setMsg(r.ok ? { ok: true, text: r.message ?? 'Synced.' } : { ok: false, text: r.error }); })}>
        {pending ? 'Syncing… (can take a minute)' : 'Sync now'}
      </button>
      <Status msg={msg} />
    </div>
  );
}

export function Disconnect({ provider }: { provider: Provider }) {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const extra = provider === 'toast' ? ' To fully remove access, also delete the credentials in Toast Web.' : '';
  return (
    <>
      <button type="button" className="link-btn danger" disabled={pending}
        onClick={() => { if (confirm(`Disconnect ${NAME[provider]}? MiseView stops receiving new sales. Sales already imported stay.${extra}`)) start(async () => { const r = await disconnectPos(provider); setMsg(r.ok ? null : { ok: false, text: r.error }); }); }}>
        Disconnect {NAME[provider]}
      </button>
      <Status msg={msg} />
    </>
  );
}

/** Square: pick from the account's locations. Toast: paste the location's ID (GUID). */
export function LocationLink({ provider, locationId, value, options }: { provider: Provider; locationId: string; value: string; options?: { id: string; name: string }[] }) {
  const [v, setV] = useState(value);
  const [text, setText] = useState(value);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const save = (next: string, prev: string) => start(async () => {
    const r = await linkLocation(provider, locationId, next || null);
    if (!r.ok) { setV(prev); setText(prev); setMsg({ ok: false, text: r.error }); } else { setV(next); setMsg({ ok: true, text: r.message ?? 'Saved.' }); }
  });
  if (options) {
    return (
      <span className="inline-edit">
        <select aria-label={`${NAME[provider]} location`} value={v} disabled={pending} onChange={(e) => { const prev = v; setV(e.target.value); save(e.target.value, prev); }}>
          <option value="">Not linked</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <Status msg={msg} />
      </span>
    );
  }
  return (
    <span className="inline-edit wrap">
      <input aria-label={`${NAME[provider]} location ID`} className="w-guid mono" value={text} onChange={(e) => setText(e.target.value)} placeholder="Toast location ID (GUID)" spellCheck={false} disabled={pending} />
      <button type="button" className="btn btn-sm" disabled={pending || text.trim() === v} onClick={() => save(text.trim(), v)}>{pending ? 'Checking…' : text.trim() ? 'Save' : 'Unlink'}</button>
      <Status msg={msg} />
    </span>
  );
}

export function AutoPrices({ provider, on }: { provider: Provider; on: boolean }) {
  const [v, setV] = useState(on);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <label className="check small">
      <input type="checkbox" checked={v} disabled={pending}
        onChange={(e) => { const next = e.target.checked; setV(next); start(async () => { const r = await setAutoMenuPrices(provider, next); if (!r.ok) { setV(!next); setMsg({ ok: false, text: r.error }); } else setMsg(null); }); }} />
      <span>Keep menu prices the same as {NAME[provider]} (checked daily; items with more than one price are left alone)</span>
      <Status msg={msg} />
    </label>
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

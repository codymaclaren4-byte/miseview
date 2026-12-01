'use client';

import { useState, useTransition } from 'react';
import { openPortal, startCheckout } from './actions';

export function SubscribeButton({ label }: { label: string }) {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="inline-edit wrap">
      <button type="button" className="btn" disabled={pending} onClick={() => start(async () => { const r = await startCheckout(); if (r && !r.ok) setErr(r.error); })}>{pending ? 'Opening secure checkout…' : label}</button>
      {err && <span className="err-msg">{err}</span>}
    </div>
  );
}

export function PortalButton() {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="inline-edit wrap">
      <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => start(async () => { const r = await openPortal(); if (r && !r.ok) setErr(r.error); })}>{pending ? 'Opening…' : 'Manage billing'}</button>
      {err && <span className="err-msg">{err}</span>}
    </div>
  );
}

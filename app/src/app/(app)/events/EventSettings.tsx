'use client';

import { useState, useTransition } from 'react';
import { saveSettings, type SettingsInput } from './actions';

export function EventSettings({ initial }: { initial: { prefix: string; contact: string; paymentNote: string; defaultTermsDays: number } }) {
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const r = await saveSettings(v as SettingsInput);
    setMsg(r.ok ? { ok: true, text: 'Saved. New invoices use these settings.' } : { ok: false, text: r.error });
  });
  return (
    <div className="ev-panel">
      <div className="edit-grid">
        <label className="f"><span>Invoice number prefix</span><input maxLength={12} value={v.prefix} onChange={(e) => setV({ ...v, prefix: e.target.value })} />
          <span className="hint">Numbers count up per restaurant, e.g. {v.prefix || ''}0001.</span></label>
        <label className="f"><span>Payment due after (days)</span><input inputMode="numeric" value={String(v.defaultTermsDays)} onChange={(e) => setV({ ...v, defaultTermsDays: Number(e.target.value.replace(/\D/g, '').slice(0, 3) || 0) })} /></label>
        <label className="f"><span>Contact on the invoice</span><input maxLength={200} value={v.contact} onChange={(e) => setV({ ...v, contact: e.target.value })} placeholder="Phone or email for questions" /></label>
        <label className="f wide2"><span>How to pay (printed at the bottom)</span>
          <textarea rows={2} maxLength={1000} value={v.paymentNote} onChange={(e) => setV({ ...v, paymentNote: e.target.value })} placeholder="e.g. Checks payable to … Card payments by phone." /></label>
      </div>
      <button type="button" className="btn btn-sm" disabled={pending} onClick={save}>{pending ? 'Saving…' : 'Save settings'}</button>
      {msg && <p className={msg.ok ? 'notice ok' : 'err-msg'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </div>
  );
}

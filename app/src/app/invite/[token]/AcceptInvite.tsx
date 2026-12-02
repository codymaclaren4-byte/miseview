'use client';

import { useState, useTransition } from 'react';
import { acceptInvite } from './actions';

export function AcceptInvite({ token }: { token: string }) {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [agreed, setAgreed] = useState(false);
  return (
    <>
      <label className="check small">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>I agree to the <a className="inline-link" href="https://miseview.com/terms" target="_blank" rel="noopener">Terms of Service</a> and <a className="inline-link" href="https://miseview.com/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span>
      </label>
      <div className="form-actions">
        <button type="button" className="btn" disabled={pending || !agreed} onClick={() => start(async () => { const r = await acceptInvite(token, agreed); if (r && !r.ok) setErr(r.error); })}>{pending ? 'Joining…' : 'Accept and join'}</button>
        {err && <p className="err-msg" role="alert">{err}</p>}
      </div>
    </>
  );
}

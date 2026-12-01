'use client';

import { useState, useTransition } from 'react';
import { acceptInvite } from './actions';

export function AcceptInvite({ token }: { token: string }) {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="form-actions">
      <button type="button" className="btn" disabled={pending} onClick={() => start(async () => { const r = await acceptInvite(token); if (r && !r.ok) setErr(r.error); })}>{pending ? 'Joining…' : 'Accept and join'}</button>
      {err && <p className="err-msg" role="alert">{err}</p>}
    </div>
  );
}

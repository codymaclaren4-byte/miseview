'use client';

import { useState, useTransition } from 'react';
import { setBeta } from './actions';

export function BetaToggle({ orgId, beta, name }: { orgId: string; beta: boolean; name: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span>
      <button type="button" className={beta ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm'} disabled={pending}
        aria-label={`${beta ? 'Unmark' : 'Mark'} ${name} as a beta restaurant`}
        onClick={() => start(async () => { setError(null); const r = await setBeta(orgId, !beta); if (r?.error) setError(r.error); })}>
        {pending ? 'Saving…' : beta ? 'Unmark' : 'Mark as beta'}
      </button>
      {error && <span className="form-status err" role="alert"> {error}</span>}
    </span>
  );
}

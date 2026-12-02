'use client';

import Link from 'next/link';
import { useEffect } from 'react';

// Shown instead of a broken page. The server already recorded the error (see instrumentation.ts).
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { /* recorded server-side; nothing personal is sent from the browser */ }, [error]);
  return (
    <div className="page narrow">
      <header className="page-head"><p className="eyebrow">Something went wrong</p><h1 className="h3">This page didn’t load</h1>
        <p className="muted">We’ve been notified. Your data is safe. Try again, or go back to the overview.</p></header>
      <div className="form-actions">
        <button type="button" className="btn" onClick={() => reset()}>Try again</button>
        <Link className="btn btn-ghost" href="/">Overview</Link>
      </div>
      {error.digest && <p className="fine">Reference: {error.digest}</p>}
    </div>
  );
}

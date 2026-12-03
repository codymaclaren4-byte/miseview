'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { reportClientError } from '../report-actions';

// Shown instead of a broken page. Server errors are recorded by instrumentation.ts; browser-only ones are sent here.
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // Only the message, its digest and the page address go to the server (scrubbed there); nothing from the page itself.
    void reportClientError({ message: String(error.message ?? '').slice(0, 300), digest: error.digest, path: window.location.pathname.slice(0, 200) }).catch(() => {});
  }, [error]);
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

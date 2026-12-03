'use client';

import { useEffect } from 'react';
import { reportClientError } from './report-actions';

// Last-resort error screen (the whole app failed to render).
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    void reportClientError({ message: String(error.message ?? '').slice(0, 300), digest: error.digest, path: window.location.pathname.slice(0, 200) }).catch(() => {});
  }, [error]);
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', padding: 32 }}>
        <h1>Something went wrong</h1>
        <p>We’ve been notified. Your data is safe.</p>
        <button type="button" onClick={() => reset()}>Try again</button>
      </body>
    </html>
  );
}

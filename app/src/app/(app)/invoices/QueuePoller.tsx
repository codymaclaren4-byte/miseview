'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { kickQueue } from './actions';

/**
 * While invoices are waiting or being read: nudge the reading queue and refresh the page.
 * (The queue also starts right after an upload; this keeps it moving and recovers retries.)
 */
export function QueuePoller({ intervalMs = 5000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      if (stopped || document.hidden) return;
      try { await kickQueue(); } catch { /* ignore; next tick retries */ }
      router.refresh();
    };
    const t = setInterval(tick, intervalMs);
    return () => { stopped = true; clearInterval(t); };
  }, [router, intervalMs]);
  return null;
}

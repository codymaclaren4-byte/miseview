'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Refreshes the page every few seconds while the invoice is being read. */
export function StatusPoller({ intervalMs = 3000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(t);
  }, [router, intervalMs]);
  return null;
}

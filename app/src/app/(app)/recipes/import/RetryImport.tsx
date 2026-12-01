'use client';

import { useTransition } from 'react';
import { retryImport } from './actions';

export function RetryImport({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return <button type="button" className="link-btn small-gap" disabled={pending} onClick={() => start(async () => { await retryImport(id); })}>{pending ? 'Retrying…' : 'Try again'}</button>;
}

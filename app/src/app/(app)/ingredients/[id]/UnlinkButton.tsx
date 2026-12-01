'use client';

import { useTransition } from 'react';
import { unlinkLine } from '../actions';

export function UnlinkButton({ lineId }: { lineId: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className="link-btn small-gap" disabled={pending}
      onClick={() => { if (confirm('Unlink this purchase from the ingredient? MiseView will also forget this match for future invoices.')) start(async () => { await unlinkLine(lineId); }); }}>
      {pending ? 'Unlinking…' : 'Unlink'}
    </button>
  );
}

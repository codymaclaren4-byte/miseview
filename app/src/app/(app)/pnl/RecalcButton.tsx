'use client';

import { useTransition } from 'react';
import { recalculate } from './actions';

export function RecalcButton({ weekStart, locationId }: { weekStart: string; locationId: string | null }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className="link-btn" disabled={pending}
      onClick={() => { if (confirm('Recalculate this week? Its saved numbers will be replaced using that week’s ingredient prices and the current recipes and sales.')) start(async () => { await recalculate(weekStart, locationId); }); }}>
      {pending ? 'Recalculating…' : 'Recalculate'}
    </button>
  );
}

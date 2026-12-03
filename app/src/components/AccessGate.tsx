'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** When a trial or subscription has ended, every page except Billing shows how to continue. Data is kept. */
/** Same pages the server keeps open without access (lib/workspace.ts OPEN_WITHOUT_ACCESS). */
const OPEN = ['/billing', '/account', '/team', '/admin'];

export function AccessGate({ blocked, isOwner, notStarted = false, trialDays = 14, children }: { blocked: boolean; isOwner: boolean; notStarted?: boolean; trialDays?: number; children: React.ReactNode }) {
  const path = usePathname();
  // Billing (to pay), Account & data (download or delete), Team and the founder's admin pages always stay reachable.
  if (!blocked || OPEN.some((p) => path === p || path.startsWith(`${p}/`))) return <>{children}</>;
  return (
    <div className="page narrow">
      {notStarted ? (
        <header className="page-head"><p className="eyebrow">Welcome</p><h1 className="h3">Start your {trialDays}-day free trial</h1>
          <p className="muted">Choose monthly or annual billing to begin. A card is needed to start, and you won’t be charged until the trial ends.</p></header>
      ) : (
        <header className="page-head"><p className="eyebrow">Billing</p><h1 className="h3">Your MiseView access has paused</h1>
          <p className="muted">The free trial or subscription has ended. Everything you entered is kept safe.</p></header>
      )}
      {isOwner
        ? <p><Link className="btn" href="/billing">{notStarted ? 'Start free trial' : 'Go to Billing'}</Link></p>
        : <p className="muted">Please ask the owner of this restaurant to update billing.</p>}
    </div>
  );
}

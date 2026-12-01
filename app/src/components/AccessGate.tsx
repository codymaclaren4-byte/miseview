'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** When a trial or subscription has ended, every page except Billing shows how to continue. Data is kept. */
export function AccessGate({ blocked, isOwner, children }: { blocked: boolean; isOwner: boolean; children: React.ReactNode }) {
  const path = usePathname();
  if (!blocked || path.startsWith('/billing')) return <>{children}</>;
  return (
    <div className="page narrow">
      <header className="page-head"><p className="eyebrow">Billing</p><h1 className="h3">Your MiseView access has paused</h1>
        <p className="muted">The free trial or subscription has ended. Everything you entered is kept safe.</p></header>
      {isOwner
        ? <p><Link className="btn" href="/billing">Go to Billing</Link></p>
        : <p className="muted">Please ask the owner of this restaurant to update billing.</p>}
    </div>
  );
}

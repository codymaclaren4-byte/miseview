'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { switchOrg } from '@/app/(app)/switch-actions';

/** The restaurant name in the sidebar; a picker when you belong to more than one. */
export function OrgSwitcher({ current, orgs, roleLabel }: { current: string; orgs: { id: string; name: string }[]; roleLabel: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const name = orgs.find((o) => o.id === current)?.name ?? '';
  if (orgs.length < 2) {
    return <div className="org-chip" title={name}><span className="org-name">{name}</span><span className="org-role">{roleLabel}</span></div>;
  }
  return (
    <label className="org-chip org-switch" title="Switch restaurant">
      <span className="sr-only">Restaurant</span>
      <select value={current} disabled={pending} onChange={(e) => { const id = e.target.value; start(async () => { await switchOrg(id); router.push('/'); router.refresh(); }); }}>
        {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
      <span className="org-role">{pending ? 'Switching…' : roleLabel}</span>
    </label>
  );
}

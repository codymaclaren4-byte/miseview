import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { adminClient } from '@/lib/supabase/admin';
import { isAdmin } from '@/lib/errors/scrub';
import { BETA_MAX_RESTAURANTS } from '@/lib/billing/stripe';
import { formatDate } from '@/core/format';
import { BetaToggle } from './BetaToggle';

export const metadata: Metadata = { title: 'Beta restaurants', robots: { index: false } };

// Founder only (ADMIN_EMAILS). Everyone else gets a plain 404.
export default async function BetaPage() {
  const ws = await requireWorkspace();
  if (!isAdmin(ws.user.email)) notFound();
  const { data: orgs } = await adminClient().from('organizations')
    .select('id, name, created_at, beta_tester, subscriptions(status, plan_code)')
    .order('beta_tester', { ascending: false }).order('created_at', { ascending: false }).limit(500);
  const marked = (orgs ?? []).filter((o) => o.beta_tester).length;
  return (
    <div className="page wide">
      <header className="page-head"><p className="eyebrow">Admin</p><h1 className="h3">Beta restaurants</h1>
        <p className="muted small">Beta restaurants get a further $100 off the annual plan every year, applied automatically when they check out on the annual plan. {marked} of {BETA_MAX_RESTAURANTS} used. Mark a restaurant before it checks out; changing it later doesn’t change an existing subscription.</p></header>
      <div className="table-wrap"><table className="table compact">
        <thead><tr><th scope="col">Restaurant</th><th scope="col">Signed up</th><th scope="col">Billing</th><th scope="col">Beta</th></tr></thead>
        <tbody>{(orgs ?? []).map((o) => {
          const s = (Array.isArray(o.subscriptions) ? o.subscriptions[0] : o.subscriptions) as { status: string; plan_code: string } | null;
          return (
            <tr key={o.id}><td>{o.name}</td><td className="tnum small">{formatDate(o.created_at)}</td>
              <td className="small">{s ? `${s.status}${s.plan_code === 'standard_annual' ? ' · annual' : ''}` : '-'}</td>
              <td><BetaToggle orgId={o.id} beta={o.beta_tester} name={o.name} /></td></tr>
          );
        })}</tbody>
      </table></div>
    </div>
  );
}

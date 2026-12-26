import Image from 'next/image';
import Link from 'next/link';
import { requireWorkspace, ROLE_LABELS, type Role } from '@/lib/workspace';
import { NavLink } from '@/components/NavLink';
import { AccessGate } from '@/components/AccessGate';
import { OrgSwitcher } from '@/components/OrgSwitcher';
import { createClient } from '@/lib/supabase/server';
import { daysUntil, isFuture } from '@/lib/billing/days';

// Navigation by role. Pages also check roles on the server; this only hides what people can't use.
const KITCHEN: Role[] = ['owner', 'manager', 'chef'];
const MANAGERS: Role[] = ['owner', 'manager'];
const NAV: { href: string; label: string; roles: Role[] }[] = [
  { href: '/', label: 'Overview', roles: ['owner', 'manager', 'chef', 'employee'] },
  { href: '/invoices', label: 'Invoices', roles: KITCHEN },
  { href: '/spending', label: 'Spending', roles: KITCHEN },
  { href: '/credits', label: 'Credits', roles: KITCHEN },
  { href: '/ingredients', label: 'Ingredients', roles: KITCHEN },
  { href: '/recipes', label: 'Recipes', roles: KITCHEN },
  { href: '/menu', label: 'Menu', roles: KITCHEN },
  { href: '/equipment', label: 'Equipment', roles: ['owner', 'manager', 'chef', 'employee'] },
  { href: '/sales', label: 'Sales', roles: MANAGERS },
  { href: '/events', label: 'Events', roles: MANAGERS },
  { href: '/pnl', label: 'Weekly P&L', roles: MANAGERS },
  { href: '/advisor', label: 'Advisor', roles: MANAGERS },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ws = await requireWorkspace();
  const display = ws.user.fullName || ws.user.email || 'Account';
  const role = ws.org.role;
  // Runs alongside the page's own data loading (layout and page render together), so it adds no wait.
  const supabase = await createClient();
  const hasAccess = ws.org.hasAccess;
  // Owners and managers can read the subscription (managers then see "not started yet", not "ended").
  const [{ data: sub }, { data: plan }] = await Promise.all([
    role === 'owner' || role === 'manager' ? supabase.from('subscriptions').select('status, trial_ends_at, stripe_subscription_id').eq('org_id', ws.org.id).maybeSingle() : Promise.resolve({ data: null }),
    hasAccess ? Promise.resolve({ data: null }) : supabase.from('plans').select('trial_days').eq('code', 'standard').maybeSingle(),
  ]);
  // Trial countdown for the owner (the card is already on file; Stripe charges when it ends).
  const trialDays = role === 'owner' && sub?.status === 'trialing' && sub.trial_ends_at && isFuture(sub.trial_ends_at) ? daysUntil(sub.trial_ends_at) : null;
  const notStarted = sub?.status === 'incomplete' && !sub.stripe_subscription_id;
  return (
    <div className="app-shell">
      <aside className="app-side" aria-label="Main navigation">
        <Link href="/" className="app-brand" aria-label="MiseView overview">
          <Image src="/logo-wordmark.png" alt="MiseView" width={1079} height={169} priority />
        </Link>
        <OrgSwitcher current={ws.org.id} orgs={ws.orgs.map((o) => ({ id: o.id, name: o.name }))} roleLabel={ROLE_LABELS[role]} />
        <nav className="app-nav">
          {NAV.filter((n) => n.roles.includes(role)).map((n) => <NavLink key={n.href} href={n.href}>{n.label}</NavLink>)}
          <p className="group">Workspace</p>
          {KITCHEN.includes(role) && <NavLink href="/setup">Setup assistant</NavLink>}
          {MANAGERS.includes(role) && <NavLink href="/locations">Locations</NavLink>}
          <NavLink href="/team">Team</NavLink>
          {MANAGERS.includes(role) && <NavLink href="/billing">Billing</NavLink>}
          <NavLink href="/account">Account &amp; data</NavLink>
        </nav>
        <div className="app-user">
          <span className="avatar" aria-hidden="true">{display.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')}</span>
          <span className="user-name" title={ws.user.email ?? undefined}>{display}</span>
          <form action="/auth/signout" method="post">
            <button type="submit" className="link-btn">Log out</button>
          </form>
        </div>
      </aside>
      <main id="main" className="app-main">
        {trialDays !== null && (
          <p className="trial-bar">Free trial: <strong>{trialDays === 0 ? 'last day' : `${trialDays} day${trialDays === 1 ? '' : 's'} left`}</strong>. Your first charge is when it ends. <a className="inline-link" href="/billing">Billing</a></p>
        )}
        <AccessGate blocked={hasAccess === false} isOwner={role === 'owner'} notStarted={notStarted} trialDays={plan?.trial_days ?? 14}>{children}</AccessGate>
        <footer className="app-foot">
          <p>Figures are estimates based on the data you enter and connect; AI-read invoices can contain mistakes, so review before approving. MiseView isn’t accounting, tax or financial advice.</p>
          <p><a href="https://miseview.com/terms">Terms</a> · <a href="https://miseview.com/privacy">Privacy</a> · <a href="mailto:support@miseview.com">support@miseview.com</a></p>
        </footer>
      </main>
    </div>
  );
}

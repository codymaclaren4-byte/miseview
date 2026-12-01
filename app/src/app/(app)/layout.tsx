import Image from 'next/image';
import Link from 'next/link';
import { requireWorkspace, ROLE_LABELS } from '@/lib/workspace';
import { NavLink } from '@/components/NavLink';

// Features appear here as links only once they are built and tested.
const NAV: { href?: string; label: string }[] = [
  { href: '/', label: 'Overview' },
  { href: '/invoices', label: 'Invoices' },
  { href: '/spending', label: 'Spending' },
  { href: '/ingredients', label: 'Ingredients' },
  { href: '/recipes', label: 'Recipes' },
  { href: '/menu', label: 'Menu' },
  { href: '/sales', label: 'Sales' },
  { href: '/pnl', label: 'Weekly P&L' },
  { href: '/advisor', label: 'Advisor' },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ws = await requireWorkspace();
  const display = ws.user.fullName || ws.user.email || 'Account';
  return (
    <div className="app-shell">
      <aside className="app-side" aria-label="Main navigation">
        <Link href="/" className="app-brand" aria-label="MiseView overview">
          <Image src="/logo-wordmark.png" alt="MiseView" width={1079} height={169} priority />
        </Link>
        <div className="org-chip" title={ws.org.name}>
          <span className="org-name">{ws.org.name}</span>
          <span className="org-role">{ROLE_LABELS[ws.org.role]}</span>
        </div>
        <nav className="app-nav">
          {NAV.map((n) =>
            n.href ? (
              <NavLink key={n.label} href={n.href}>{n.label}</NavLink>
            ) : (
              <span key={n.label} className="nav-item disabled" aria-disabled="true">
                {n.label}<em>Soon</em>
              </span>
            ),
          )}
          <p className="group">Workspace</p>
          <NavLink href="/setup">Setup assistant</NavLink>
          <NavLink href="/team">Team</NavLink>
        </nav>
        <div className="app-user">
          <span className="user-name" title={ws.user.email ?? undefined}>{display}</span>
          <form action="/auth/signout" method="post">
            <button type="submit" className="link-btn">Log out</button>
          </form>
        </div>
      </aside>
      <main id="main" className="app-main">{children}</main>
    </div>
  );
}

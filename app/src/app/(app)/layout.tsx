import Image from 'next/image';
import Link from 'next/link';
import { requireWorkspace, ROLE_LABELS, type Role } from '@/lib/workspace';
import { NavLink } from '@/components/NavLink';

// Navigation by role. Pages also check roles on the server; this only hides what people can't use.
const KITCHEN: Role[] = ['owner', 'manager', 'chef'];
const MANAGERS: Role[] = ['owner', 'manager'];
const NAV: { href: string; label: string; roles: Role[] }[] = [
  { href: '/', label: 'Overview', roles: ['owner', 'manager', 'chef', 'employee'] },
  { href: '/invoices', label: 'Invoices', roles: KITCHEN },
  { href: '/spending', label: 'Spending', roles: KITCHEN },
  { href: '/ingredients', label: 'Ingredients', roles: KITCHEN },
  { href: '/recipes', label: 'Recipes', roles: KITCHEN },
  { href: '/menu', label: 'Menu', roles: KITCHEN },
  { href: '/equipment', label: 'Equipment', roles: ['owner', 'manager', 'chef', 'employee'] },
  { href: '/sales', label: 'Sales', roles: MANAGERS },
  { href: '/pnl', label: 'Weekly P&L', roles: MANAGERS },
  { href: '/advisor', label: 'Advisor', roles: MANAGERS },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ws = await requireWorkspace();
  const display = ws.user.fullName || ws.user.email || 'Account';
  const role = ws.org.role;
  return (
    <div className="app-shell">
      <aside className="app-side" aria-label="Main navigation">
        <Link href="/" className="app-brand" aria-label="MiseView overview">
          <Image src="/logo-wordmark.png" alt="MiseView" width={1079} height={169} priority />
        </Link>
        <div className="org-chip" title={ws.org.name}>
          <span className="org-name">{ws.org.name}</span>
          <span className="org-role">{ROLE_LABELS[role]}</span>
        </div>
        <nav className="app-nav">
          {NAV.filter((n) => n.roles.includes(role)).map((n) => <NavLink key={n.href} href={n.href}>{n.label}</NavLink>)}
          <p className="group">Workspace</p>
          {KITCHEN.includes(role) && <NavLink href="/setup">Setup assistant</NavLink>}
          <NavLink href="/team">Team</NavLink>
        </nav>
        <div className="app-user">
          <span className="avatar" aria-hidden="true">{display.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')}</span>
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

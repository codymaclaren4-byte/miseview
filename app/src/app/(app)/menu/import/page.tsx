import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { adminClient } from '@/lib/supabase/admin';
import { squareConfig } from '@/lib/pos/square';
import { MenuImporter } from './MenuImporter';

export const metadata: Metadata = { title: 'Import menu from your POS' };

export default async function MenuImportPage() {
  const ws = await requireWorkspace();
  if (!['owner', 'manager', 'chef'].includes(ws.org.role)) redirect('/');
  // Which POS are connected (chefs can't read connections themselves; only the provider name and status are used).
  const { data: conns } = await adminClient().from('pos_connections').select('provider, status').eq('org_id', ws.org.id);
  const connected = (conns ?? []).filter((c) => c.status === 'active' && (c.provider === 'toast' || squareConfig())).map((c) => c.provider as 'square' | 'toast');
  return (
    <div className="page wide">
      <nav className="crumbs"><Link href="/menu">Menu</Link> / Import from your POS</nav>
      <header className="page-head">
        <p className="eyebrow">Menu</p>
        <h1 className="h3">Import your menu from your POS</h1>
        <p className="muted small">Adds the items and prices you sell, so you don’t type them in. You choose what’s added; nothing changes until you click Apply. Each new item still needs its parts (ingredients and recipes) to be costed.</p>
      </header>
      <MenuImporter connected={connected} />
    </div>
  );
}

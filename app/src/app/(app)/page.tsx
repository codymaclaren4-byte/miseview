import type { Metadata } from 'next';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Overview' };

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  const sp = await searchParams;
  const supabase = await createClient();
  const { count: locationCount } = await supabase
    .from('locations').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id);
  const { count: memberCount } = await supabase
    .from('memberships').select('user_id', { count: 'exact', head: true }).eq('org_id', ws.org.id);

  return (
    <div className="page">
      {sp.notice === 'password-updated' && <p className="notice ok">Your password has been updated.</p>}
      <header className="page-head">
        <p className="eyebrow">Overview</p>
        <h1 className="h3">{ws.org.name}</h1>
      </header>

      {/* No financial figures until real invoices and recipes exist: nothing here is estimated or sample data. */}
      <section className="empty-panel" aria-labelledby="getting-started">
        <h2 id="getting-started" className="h4">Getting started</h2>
        <p className="muted">Your numbers will appear here once MiseView has your invoices and recipes. Nothing is estimated or filled in for you.</p>
        <ol className="steps">
          <li className="done"><strong>Create your restaurant</strong><span>Done</span></li>
          <li><strong>Upload supplier invoices</strong><span>Coming in the next update</span></li>
          <li><strong>Add your recipes</strong><span>Coming soon</span></li>
          <li><strong>See food cost and menu margins</strong><span>After invoices and recipes</span></li>
        </ol>
      </section>

      <dl className="facts">
        <div><dt>Locations</dt><dd className="tnum">{locationCount ?? '—'}</dd></div>
        <div><dt>Team members</dt><dd className="tnum">{memberCount ?? '—'}</dd></div>
        <div><dt>Plan</dt><dd>Private beta</dd></div>
      </dl>
    </div>
  );
}

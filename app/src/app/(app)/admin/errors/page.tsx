import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { adminClient } from '@/lib/supabase/admin';
import { isAdmin } from '@/lib/errors/scrub';
import { formatDate } from '@/core/format';

export const metadata: Metadata = { title: 'Errors', robots: { index: false } };

// Founder only (ADMIN_EMAILS). Everyone else gets a plain 404.
export default async function ErrorsPage() {
  const ws = await requireWorkspace();
  if (!isAdmin(ws.user.email)) notFound();
  const { data: rows } = await adminClient().from('app_errors').select('signature, kind, route, message, occurrences, first_seen, last_seen').order('last_seen', { ascending: false }).limit(200);
  return (
    <div className="page wide">
      <header className="page-head"><p className="eyebrow">Admin</p><h1 className="h3">Errors</h1>
        <p className="muted small">Server errors and failed background jobs across all restaurants, newest first. Messages are scrubbed of personal data.</p></header>
      {!rows?.length ? <p className="muted">No errors recorded.</p> : (
        <div className="table-wrap"><table className="table compact">
          <thead><tr><th scope="col">Last seen</th><th scope="col">Where</th><th scope="col">What</th><th scope="col" className="num">Times</th><th scope="col">First seen</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.signature}><td className="tnum small">{formatDate(r.last_seen)}</td><td className="small mono">{r.kind} {r.route}</td><td className="small">{r.message}</td><td className="num tnum">{r.occurrences}</td><td className="tnum small">{formatDate(r.first_seen)}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

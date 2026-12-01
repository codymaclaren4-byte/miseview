import type { Metadata } from 'next';
import { requireWorkspace, ROLE_LABELS, type Role } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Team' };

export default async function TeamPage() {
  const ws = await requireWorkspace();
  const supabase = await createClient();
  const { data: members } = await supabase
    .from('memberships').select('user_id, role, created_at').eq('org_id', ws.org.id).order('created_at');
  const ids = (members ?? []).map((m) => m.user_id);
  const { data: profiles } = ids.length
    ? await supabase.from('profiles').select('id, full_name').in('id', ids)
    : { data: [] as { id: string; full_name: string | null }[] };
  const names = new Map((profiles ?? []).map((p) => [p.id, p.full_name]));

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Workspace</p>
        <h1 className="h3">Team</h1>
        <p className="muted">People with access to {ws.org.name}. Inviting teammates is coming in the next update.</p>
      </header>
      <div className="table-wrap">
      <table className="table">
        <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Joined</th></tr></thead>
        <tbody>
          {(members ?? []).map((m) => (
            <tr key={m.user_id}>
              <td>{names.get(m.user_id) || 'Unnamed member'}{m.user_id === ws.user.id ? <span className="you"> (you)</span> : null}</td>
              <td>{ROLE_LABELS[m.role as Role]}</td>
              <td className="tnum">{new Date(m.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

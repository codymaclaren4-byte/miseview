import type { Metadata } from 'next';
import { requireWorkspace, ROLE_LABELS, type Role } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { formatDate } from '@/core/format';
import { InviteForm, MemberControls, RevokeInvite } from './TeamControls';

export const metadata: Metadata = { title: 'Team' };

export default async function TeamPage() {
  const ws = await requireWorkspace();
  const supabase = await createClient();
  const canInvite = ws.org.role === 'owner' || ws.org.role === 'manager';
  const isOwner = ws.org.role === 'owner';
  const [{ data: members }, { data: invites }] = await Promise.all([
    supabase.from('memberships').select('user_id, role, created_at').eq('org_id', ws.org.id).order('created_at'),
    canInvite ? supabase.from('invitations').select('id, email, role, expires_at').eq('org_id', ws.org.id).is('accepted_at', null).is('revoked_at', null).gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false })
      : Promise.resolve({ data: [] as { id: string; email: string; role: string; expires_at: string }[] }),
  ]);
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
        <p className="muted">People with access to {ws.org.name}. Each person signs in with their own login; roles decide what they can see.</p>
      </header>
      {canInvite && (
        <section aria-labelledby="inv-h">
          <h2 id="inv-h" className="h4">Invite someone</h2>
          <InviteForm canInviteManagers={isOwner} />
        </section>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Joined</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {(members ?? []).map((m) => (
              <tr key={m.user_id}>
                <td>{names.get(m.user_id) || 'Unnamed member'}{m.user_id === ws.user.id ? <span className="you"> (you)</span> : null}</td>
                <td>{ROLE_LABELS[m.role as Role]}</td>
                <td className="tnum">{formatDate(m.created_at)}</td>
                <td className="actions"><MemberControls userId={m.user_id} role={m.role} isSelf={m.user_id === ws.user.id} isOwner={isOwner} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canInvite && (invites ?? []).length > 0 && (
        <section aria-labelledby="pend-h">
          <h2 id="pend-h" className="h4">Waiting to accept</h2>
          <ul className="plain-list">{(invites ?? []).map((i) => (
            <li key={i.id} className="small">{i.email} <span className="muted">· {ROLE_LABELS[i.role as Role]} · link works until {formatDate(i.expires_at)}</span> <RevokeInvite id={i.id} /></li>
          ))}</ul>
        </section>
      )}
    </div>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { changeRole, invite, removeMember, revokeInvite } from './actions';

type Msg = { ok: boolean; text: string } | null;
const Status = ({ msg }: { msg: Msg }) => (msg ? <span className={msg.ok ? 'ok-msg' : 'err-msg'} role="status">{msg.text}</span> : null);

export function InviteForm({ canInviteManagers }: { canInviteManagers: boolean }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('employee');
  const [msg, setMsg] = useState<Msg>(null);
  const [link, setLink] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="edit-panel plain">
      <div className="inline-edit wrap">
        <label className="sr-only" htmlFor="inv-email">Email</label>
        <input id="inv-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@restaurant.com" autoComplete="off" />
        <label className="sr-only" htmlFor="inv-role">Role</label>
        <select id="inv-role" value={role} onChange={(e) => setRole(e.target.value)}>
          {canInviteManagers && <option value="manager">Manager: everything except billing and roles</option>}
          <option value="chef">Chef: invoices, recipes, menu, spending</option>
          <option value="employee">Employee: equipment and oil log only</option>
        </select>
        <button type="button" className="btn btn-sm" disabled={pending || !email} onClick={() => start(async () => {
          const r = await invite(email, role);
          if (!r.ok) { setMsg({ ok: false, text: r.error }); setLink(null); return; }
          setEmail(''); setLink(r.link ?? null);
          setMsg({ ok: true, text: r.emailed ? 'Invitation emailed. You can also send them this link:' : 'Invitation created. Send them this link (email sending isn’t set up yet):' });
        })}>{pending ? 'Inviting…' : 'Invite'}</button>
      </div>
      <Status msg={msg} />
      {link && (
        <div className="inline-edit wrap">
          <input className="mono w-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Invitation link" />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(link).then(() => setMsg({ ok: true, text: 'Link copied. It works for 7 days, only for that email address.' }))}>Copy link</button>
        </div>
      )}
    </div>
  );
}

export function RevokeInvite({ id }: { id: string }) {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button type="button" className="link-btn" disabled={pending} onClick={() => start(async () => { const r = await revokeInvite(id); setErr(r.ok ? null : r.error); })}>Revoke</button>
      {err && <span className="err-msg"> {err}</span>}
    </>
  );
}

export function MemberControls({ userId, role, isSelf, isOwner }: { userId: string; role: string; isSelf: boolean; isOwner: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-edit wrap">
      {isOwner && !isSelf && role !== 'owner' && (
        <select aria-label="Role" value={role} disabled={pending} onChange={(e) => { const v = e.target.value; start(async () => { const r = await changeRole(userId, v); setMsg(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: r.error }); }); }}>
          <option value="manager">Manager</option><option value="chef">Chef</option><option value="employee">Employee</option>
        </select>
      )}
      {((isOwner && !isSelf && role !== 'owner') || (isSelf && role !== 'owner')) && (
        <button type="button" className="link-btn danger" disabled={pending} onClick={() => {
          if (confirm(isSelf ? 'Leave this restaurant? You’ll lose access until someone invites you again.' : 'Remove this person? They lose access right away. Their past work stays.')) {
            start(async () => { const r = await removeMember(userId); setMsg(r.ok ? null : { ok: false, text: r.error }); if (r.ok && isSelf) router.push('/'); });
          }
        }}>{isSelf ? 'Leave' : 'Remove'}</button>
      )}
      <Status msg={msg} />
    </span>
  );
}

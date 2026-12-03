import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import { ROLE_LABELS, type Role } from '@/lib/workspace';
import { AcceptInvite } from './AcceptInvite';

export const metadata: Metadata = { title: 'Invitation', robots: { index: false } };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = await createClient();
  const [{ data }, user] = await Promise.all([
    /^[A-Za-z0-9_-]{20,100}$/.test(token) ? supabase.rpc('invitation_preview', { p_token: token }) : Promise.resolve({ data: [] }),
    getUserClaims(),
  ]);
  const inv = data?.[0];
  const next = encodeURIComponent(`/invite/${token}`);
  return (
    <div className="auth-shell">
      <header className="auth-top"><Image src="/logo-wordmark.png" alt="MiseView" width={1079} height={169} className="auth-logo" priority /></header>
      <main id="main" className="auth-main">
        <div className="auth-card">
          <p className="eyebrow">Invitation</p>
          {!inv || inv.state !== 'valid' ? (
            <>
              <h1 className="h3">This invitation can’t be used</h1>
              <p className="muted auth-sub">{inv?.state === 'expired' ? 'It has expired.' : inv?.state === 'used' ? 'It was already accepted.' : inv?.state === 'revoked' ? 'It was cancelled.' : 'The link isn’t valid.'} Ask the person who invited you to send a new one.</p>
            </>
          ) : (
            <>
              <h1 className="h3">Join {inv.org_name}</h1>
              <p className="muted auth-sub">You’re invited as <strong>{ROLE_LABELS[inv.role as Role]}</strong>. The invitation is for <strong>{inv.email}</strong>; sign in or create an account with that email address.</p>
              {user ? (
                user.email?.toLowerCase() === inv.email
                  ? <AcceptInvite token={token} />
                  : (<><p className="err-msg">You’re signed in as {user.email}. To accept, sign out, then sign in as {inv.email}; you’ll come straight back here.</p>
                    <form action="/auth/signout" method="post"><input type="hidden" name="next" value={`/invite/${token}`} /><button type="submit" className="btn btn-ghost">Sign out</button></form></>)
              ) : (
                <div className="form-actions">
                  <Link className="btn" href={`/signup?next=${next}`}>Create an account</Link>
                  <Link className="btn btn-ghost" href={`/login?next=${next}`}>Log in</Link>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

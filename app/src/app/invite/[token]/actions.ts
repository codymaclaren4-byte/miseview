'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import { ORG_COOKIE } from '@/lib/workspace';
import { recordTermsAccepted } from '@/lib/legal-record';

export async function acceptInvite(token: string, agreed: boolean): Promise<{ ok: false; error: string } | undefined> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return { ok: false, error: 'This invitation link isn’t valid.' };
  const claims = await getUserClaims();
  if (!claims) redirect(`/login?next=${encodeURIComponent(`/invite/${token}`)}`);
  if (agreed !== true) return { ok: false, error: 'Please agree to the Terms of Service and Privacy Policy to join.' };
  if (!(await recordTermsAccepted(claims.id))) return { ok: false, error: 'We couldn’t save your agreement. Please try again.' };
  const supabase = await createClient();
  const { data: orgId, error } = await supabase.rpc('accept_invitation', { p_token: token });
  if (error || !orgId) {
    const m = error?.message ?? '';
    return { ok: false, error: /different email/.test(m) ? 'This invitation was sent to a different email address.' : /Verify your email/.test(m) ? 'Confirm your email address first (check your inbox), then try again.' : 'This invitation is invalid or has expired.' };
  }
  (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 365 });
  redirect('/');
}

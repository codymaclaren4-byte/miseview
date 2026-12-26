'use server';

import { createClient as createPlainClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { passwordSchema } from '@/lib/auth/validation';
import { publicEnv } from '@/lib/env';
import { reportError } from '@/lib/errors/report';

export type PasswordState = { ok?: boolean; error?: string; fieldErrors?: Partial<Record<'current' | 'password' | 'confirm', string[]>> } | undefined;

const text = (fd: FormData, k: string) => { const v = fd.get(k); return typeof v === 'string' ? v : ''; };

/**
 * Checks the current password without touching the signed-in session: a throwaway client (no cookies, nothing saved)
 * signs in once and is discarded. Supabase's own sign-in rate limits apply.
 */
async function currentPasswordIsRight(email: string, password: string): Promise<boolean> {
  const probe = createPlainClient(publicEnv.supabaseUrl, publicEnv.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await probe.auth.signInWithPassword({ email, password });
  if (error || !data.session) return false;
  await probe.auth.signOut({ scope: 'local' }).catch(() => {});
  return true;
}

/** Signed in, knows the current password: choose a new one. Other devices are signed out afterwards. */
export async function changePassword(_: PasswordState, fd: FormData): Promise<PasswordState> {
  const ws = await requireWorkspace();
  const parsed = z
    .object({ current: z.string().min(1, 'Enter your current password.').max(200), password: passwordSchema, confirm: z.string() })
    .refine((v) => v.password === v.confirm, { message: 'The passwords don’t match.', path: ['confirm'] })
    .refine((v) => v.password !== v.current, { message: 'Choose a password you haven’t used before.', path: ['password'] })
    .safeParse({ current: text(fd, 'current'), password: text(fd, 'password'), confirm: text(fd, 'confirm') });
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  if (!ws.user.email) return { error: 'Your login has no email address. Contact support@miseview.com.' };

  if (!(await currentPasswordIsRight(ws.user.email, parsed.data.current))) {
    return { fieldErrors: { current: ['That isn’t your current password. If you’ve forgotten it, use “Email me a reset link” below.'] } };
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    const m = error.message.toLowerCase();
    if (error.code === 'same_password') return { fieldErrors: { password: ['Choose a password you haven’t used before.'] } };
    if (error.code === 'weak_password' || m.includes('pwned') || m.includes('weak')) return { fieldErrors: { password: ['That password is too easy to guess or has appeared in a data breach. Please choose another.'] } };
    if (error.code === 'reauthentication_needed') return { error: 'For your security, log out and back in, then change your password.' };
    await reportError('account', 'change-password', error);
    return { error: 'We couldn’t change your password. Please try again.' };
  }
  await supabase.auth.signOut({ scope: 'others' });
  return { ok: true };
}

/** Signed in but has no password (Google) or forgot it: email a link to choose one (same flow as "Forgot your password?"). */
export async function emailPasswordLink(): Promise<{ ok: boolean; error?: string }> {
  const ws = await requireWorkspace();
  if (!ws.user.email) return { ok: false, error: 'Your login has no email address. Contact support@miseview.com.' };
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(ws.user.email, {
    redirectTo: `${publicEnv.appUrl}/auth/callback?next=${encodeURIComponent('/reset-password')}`,
  });
  if (error) {
    if (error.status === 429) return { ok: false, error: 'A link was sent a moment ago. Please wait a minute before asking again.' };
    await reportError('account', 'password-link', error);
    return { ok: false, error: 'We couldn’t send the email. Please try again.' };
  }
  return { ok: true };
}

'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { publicEnv } from '@/lib/env';
import { emailSchema, nameSchema, passwordSchema, safeNext } from '@/lib/auth/validation';
import { googleEnabled } from '@/lib/auth/providers';

export type FormState = {
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  values?: Record<string, string>;
} | undefined;

const field = (fd: FormData, k: string) => (typeof fd.get(k) === 'string' ? (fd.get(k) as string) : '');
const callback = (next: string) => `${publicEnv.appUrl}/auth/callback?next=${encodeURIComponent(next)}`;

// Plain-language messages. Never reveal whether an account exists.
function friendly(message: string | undefined, fallback: string) {
  const m = (message ?? '').toLowerCase();
  if (m.includes('rate limit') || m.includes('too many')) return 'Too many attempts. Please wait a few minutes and try again.';
  if (m.includes('weak') || m.includes('pwned') || m.includes('leaked')) return 'That password is too easy to guess or has appeared in a data breach. Please choose another.';
  return fallback;
}

export async function signUp(_: FormState, fd: FormData): Promise<FormState> {
  // Honeypot filled in: almost certainly a bot. Pretend it worked; create nothing.
  if (field(fd, 'hp_leave_empty')) redirect('/check-email?reason=signup');
  const parsed = z
    .object({ fullName: nameSchema, email: emailSchema, password: passwordSchema })
    .safeParse({ fullName: field(fd, 'fullName'), email: field(fd, 'email'), password: field(fd, 'password') });
  const values = { fullName: field(fd, 'fullName'), email: field(fd, 'email') };
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors, values };

  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { data: { full_name: parsed.data.fullName }, emailRedirectTo: callback(safeNext(field(fd, 'next')) === '/' ? '/onboarding' : safeNext(field(fd, 'next'))) },
  });
  if (error) {
    console.error('signup failed', error.status, error.code);
    if (error.code === 'email_address_invalid') {
      return { fieldErrors: { email: ['We can’t send email to that address. Please use a different one.'] }, values };
    }
    if (error.code === 'email_address_not_authorized') {
      return { error: 'Sign-up is limited to invited beta testers right now. Contact support@miseview.com for access.', values };
    }
    return { error: friendly(error.message, 'We couldn’t create your account. Please try again.'), values };
  }
  redirect(`/check-email?reason=signup&email=${encodeURIComponent(parsed.data.email)}`);
}

export async function signIn(_: FormState, fd: FormData): Promise<FormState> {
  const parsed = z
    .object({ email: emailSchema, password: z.string().min(1, 'Enter your password.').max(200) })
    .safeParse({ email: field(fd, 'email'), password: field(fd, 'password') });
  const values = { email: field(fd, 'email') };
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors, values };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    if (error.code === 'email_not_confirmed') {
      return { error: 'Please confirm your email first. Check your inbox for the link we sent, or sign up again to get a new one.', values };
    }
    return { error: friendly(error.message, 'That email and password don’t match. Please try again.'), values };
  }
  redirect(safeNext(field(fd, 'next')));
}

/** Google sign-in (also creates the account on first use; Supabase links it to an existing account with the same email). */
export async function signInWithGoogle(_: FormState, fd: FormData): Promise<FormState> {
  if (!(await googleEnabled())) return { error: 'Google sign-in isn’t available yet. Please use your email and password.' };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: callback(safeNext(field(fd, 'next'))), queryParams: { prompt: 'select_account' } },
  });
  if (error || !data?.url) {
    console.error('google sign-in failed', error?.status, error?.code);
    return { error: 'We couldn’t reach Google. Please try again, or use your email and password.' };
  }
  redirect(data.url);
}

export async function requestPasswordReset(_: FormState, fd: FormData): Promise<FormState> {
  const parsed = emailSchema.safeParse(field(fd, 'email'));
  const values = { email: field(fd, 'email') };
  if (!parsed.success) return { fieldErrors: { email: [parsed.error.issues[0]?.message ?? 'Enter a valid email address.'] }, values };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data, { redirectTo: callback('/reset-password') });
  if (error) {
    console.error('reset request failed', error.status, error.code);
    const msg = friendly(error.message, '');
    if (msg) return { error: msg, values };
    // Otherwise fall through: same response whether or not the account exists.
  }
  redirect(`/check-email?reason=reset&email=${encodeURIComponent(parsed.data)}`);
}

export async function updatePassword(_: FormState, fd: FormData): Promise<FormState> {
  const parsed = z
    .object({ password: passwordSchema, confirm: z.string() })
    .refine((v) => v.password === v.confirm, { message: 'The passwords don’t match.', path: ['confirm'] })
    .safeParse({ password: field(fd, 'password'), confirm: field(fd, 'confirm') });
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims) return { error: 'Your reset link has expired. Please request a new one.' };
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === 'same_password') return { fieldErrors: { password: ['Choose a password you haven’t used before.'] } };
    return { error: friendly(error.message, 'We couldn’t update your password. Please try again.') };
  }
  // Sign out other devices after a password change.
  await supabase.auth.signOut({ scope: 'others' });
  redirect('/?notice=password-updated');
}

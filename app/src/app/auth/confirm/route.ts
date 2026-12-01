import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { safeNext } from '@/lib/auth/validation';
import { publicEnv } from '@/lib/env';

// For custom email templates that link with a token hash
// ({{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/onboarding).
// Unlike /auth/callback, this works when the link is opened on a different device.
const TYPES: EmailOtpType[] = ['signup', 'email', 'recovery', 'invite', 'email_change'];

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type') as EmailOtpType | null;
  const fallbackNext = type === 'recovery' ? '/reset-password' : '/';
  const next = safeNext(searchParams.get('next'), fallbackNext);
  const base = publicEnv.appUrl;

  if (tokenHash && type && TYPES.includes(type)) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) return NextResponse.redirect(`${base}${next}`);
    console.error('otp verify failed', error.status, error.code);
  }
  return NextResponse.redirect(`${base}/login?notice=confirm-failed`);
}

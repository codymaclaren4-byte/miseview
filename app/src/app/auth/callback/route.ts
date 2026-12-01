import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { safeNext } from '@/lib/auth/validation';
import { publicEnv } from '@/lib/env';

// Email links (sign-up confirmation, password reset) and Google sign-in land here with a one-time
// code. Exchanging it signs the user in on this device.
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get('code');
  const next = safeNext(searchParams.get('next'));
  const base = publicEnv.appUrl;

  // Google sends people back with ?error=... when they cancel or Google refuses.
  if (searchParams.get('error')) return NextResponse.redirect(`${base}/login?notice=google-cancelled`);
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${base}${next}`);
    console.error('code exchange failed', error.status, error.code);
  }
  return NextResponse.redirect(`${base}/login?notice=link-expired`);
}

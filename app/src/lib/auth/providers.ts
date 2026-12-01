import 'server-only';
import { publicEnv } from '@/lib/env';

/**
 * Is Google sign-in switched on in Supabase (Authentication → Sign In / Providers → Google)?
 * Read from Supabase's public auth settings and cached for a minute, so the button appears by itself once it's on.
 * NEXT_PUBLIC_GOOGLE_SIGN_IN=off hides it regardless.
 */
export async function googleEnabled(): Promise<boolean> {
  if (process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN === 'off') return false;
  try {
    const res = await fetch(`${publicEnv.supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: publicEnv.supabaseKey }, next: { revalidate: 60 }, signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return false;
    const j = (await res.json()) as { external?: { google?: boolean } };
    return j.external?.google === true;
  } catch {
    return false;
  }
}

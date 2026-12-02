import 'server-only';
import { adminClient } from '@/lib/supabase/admin';
import { TERMS_VERSION } from '@/lib/legal';

/** Record that this person agreed to the current Terms and Privacy Policy (when, which version). False if not saved. */
export async function recordTermsAccepted(userId: string): Promise<boolean> {
  const { data, error } = await adminClient().from('profiles')
    .update({ terms_accepted_at: new Date().toISOString(), terms_version: TERMS_VERSION }).eq('id', userId).select('id');
  if (error || !data?.length) { console.error('terms record failed', error?.code ?? 'no profile'); return false; }
  return true;
}

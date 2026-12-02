'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import { ORG_COOKIE } from '@/lib/workspace';
import { TIMEZONES } from '@/lib/timezones';
import type { FormState } from '@/app/(auth)/actions';
import { adminClient } from '@/lib/supabase/admin';
import { TERMS_VERSION } from '@/lib/legal';

const schema = z.object({
  name: z.string().trim().min(1, 'Enter your restaurant’s name.').max(120, 'Use 120 characters or fewer.'),
  locationName: z.string().trim().min(1, 'Enter a name for this location.').max(120, 'Use 120 characters or fewer.'),
  timezone: z.enum(TIMEZONES.map((t) => t.id) as [string, ...string[]], { message: 'Choose a time zone.' }),
});

export async function createRestaurant(_: FormState, fd: FormData): Promise<FormState> {
  const raw = {
    name: String(fd.get('name') ?? ''),
    locationName: String(fd.get('locationName') ?? ''),
    timezone: String(fd.get('timezone') ?? ''),
  };
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors, values: raw };
  if (fd.get('agree') !== 'on') return { error: 'Please agree to the Terms of Service and Privacy Policy to continue.', values: raw };

  const claims = await getUserClaims();
  if (!claims) redirect('/login');
  const supabase = await createClient();
  const { data: orgId, error } = await supabase.rpc('create_organization', {
    p_name: parsed.data.name,
    p_location_name: parsed.data.locationName,
    p_timezone: parsed.data.timezone,
  });
  if (error || !orgId) {
    console.error('create_organization failed', error?.code);
    const limit = error?.message?.includes('limit reached');
    return { error: limit ? 'You’ve reached the limit of 5 restaurants. Contact support to add more.' : 'We couldn’t create your restaurant. Please try again.', values: raw };
  }
  // Record the agreement (which version, when).
  await adminClient().from('profiles').update({ terms_accepted_at: new Date().toISOString(), terms_version: TERMS_VERSION }).eq('id', claims.id);
  (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 365 });
  // Next: start the 14-day free trial (card required) on the Billing page.
  redirect('/billing');
}

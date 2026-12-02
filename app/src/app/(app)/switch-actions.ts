'use server';

import { cookies } from 'next/headers';
import { z } from 'zod';
import { getMemberships, ORG_COOKIE } from '@/lib/workspace';

/** Switch the restaurant you're viewing (only to one you belong to). */
export async function switchOrg(orgId: string): Promise<void> {
  if (!z.uuid().safeParse(orgId).success) return;
  const m = await getMemberships();
  if (!m?.orgs.some((o) => o.id === orgId)) return;
  (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 365 });
}

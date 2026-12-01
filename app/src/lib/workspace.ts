import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/database.types';

export type Role = Database['public']['Enums']['member_role'];
export const ORG_COOKIE = 'mv_org';

export type Workspace = {
  user: { id: string; email: string | null; fullName: string | null };
  org: { id: string; name: string; role: Role };
  orgs: { id: string; name: string; role: Role }[];
};

/** All organizations the signed-in user belongs to (RLS-limited). */
export const getMemberships = cache(async () => {
  const user = await getUserClaims();
  if (!user) return null;
  const supabase = await createClient();
  const [{ data: rows, error }, { data: profile }] = await Promise.all([
    supabase.from('memberships').select('role, org_id, organizations(name)').eq('user_id', user.id),
    supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle(),
  ]);
  if (error) throw new Error('Could not load your workspaces.');
  const orgs = (rows ?? [])
    .filter((r) => r.organizations)
    .map((r) => ({ id: r.org_id, name: r.organizations!.name, role: r.role }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { user: { ...user, fullName: profile?.full_name ?? null }, orgs };
});

/**
 * The current workspace. Redirects to /login when signed out and to /onboarding
 * when the user has no restaurant yet. The org cookie is only a preference: it is
 * honoured only if the user is actually a member.
 */
export const requireWorkspace = cache(async (): Promise<Workspace> => {
  const m = await getMemberships();
  if (!m) redirect('/login');
  if (m.orgs.length === 0) redirect('/onboarding');
  const preferred = (await cookies()).get(ORG_COOKIE)?.value;
  const org = m.orgs.find((o) => o.id === preferred) ?? m.orgs[0];
  return { user: m.user, org, orgs: m.orgs };
});

export const ROLE_LABELS: Record<Role, string> = { owner: 'Owner', manager: 'Manager', chef: 'Chef', employee: 'Employee' };

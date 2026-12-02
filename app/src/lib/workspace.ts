import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/database.types';

export type Role = Database['public']['Enums']['member_role'];
export const ORG_COOKIE = 'mv_org';

export type Workspace = {
  user: { id: string; email: string | null; fullName: string | null };
  org: { id: string; name: string; role: Role; hasAccess: boolean };
  orgs: { id: string; name: string; role: Role; hasAccess: boolean }[];
};

/** All organizations the signed-in user belongs to (RLS-limited). */
export const getMemberships = cache(async () => {
  const user = await getUserClaims();
  if (!user) return null;
  const supabase = await createClient();
  const [{ data: rows, error }, { data: profile }, { data: access }] = await Promise.all([
    supabase.from('memberships').select('role, org_id, organizations(name)').eq('user_id', user.id),
    supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle(),
    supabase.rpc('my_org_access'),
  ]);
  const accessByOrg = new Map((access ?? []).map((a) => [a.org_id, a.has_access]));
  if (error) throw new Error('Could not load your workspaces.');
  const orgs = (rows ?? [])
    .filter((r) => r.organizations)
    .map((r) => ({ id: r.org_id, name: r.organizations!.name, role: r.role, hasAccess: accessByOrg.get(r.org_id) === true }))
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
  // Billing access is enforced here, on the server, for every page and action: a restaurant whose trial hasn't started
  // or whose subscription ended can still reach Billing, Account & data (download/delete) and Team, nothing else.
  if (!org.hasAccess) {
    const path = (await headers()).get('x-mv-path') ?? '';
    if (!OPEN_WITHOUT_ACCESS.some((p) => path === p || path.startsWith(`${p}/`))) redirect('/billing');
  }
  return { user: m.user, org, orgs: m.orgs };
});

/** Pages that stay reachable without an active trial/subscription. */
const OPEN_WITHOUT_ACCESS = ['/billing', '/account', '/team', '/api/export', '/admin'];

export const ROLE_LABELS: Record<Role, string> = { owner: 'Owner', manager: 'Manager', chef: 'Chef', employee: 'Employee' };

'use server';

import { createHash, randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { publicEnv } from '@/lib/env';
import { emailSchema } from '@/lib/auth/validation';
import { escapeHtml, sendEmail } from '@/lib/email/send';

type Result = { ok: true; link?: string; emailed?: boolean; message?: string } | { ok: false; error: string };
const ROLE = z.enum(['manager', 'chef', 'employee']);
const ROLE_NAME: Record<string, string> = { manager: 'manager', chef: 'chef', employee: 'team member' };

/** Owners invite managers/chefs/employees; managers invite chefs/employees (enforced again by the database). */
export async function invite(email: string, role: string): Promise<Result> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') return { ok: false, error: 'Only owners and managers can invite people.' };
  if (!ws.org.hasAccess) return { ok: false, error: 'Start your free trial (Billing) before inviting your team.' };
  const e = emailSchema.safeParse(email);
  const r = ROLE.safeParse(role);
  if (!e.success) return { ok: false, error: 'Enter a valid email address.' };
  if (!r.success) return { ok: false, error: 'Choose a role.' };
  if (ws.org.role === 'manager' && r.data === 'manager') return { ok: false, error: 'Only the owner can invite managers.' };
  const addr = e.data.toLowerCase().trim();
  const supabase = await createClient();
  // Already on the team, or already invited and waiting?
  const { data: pending } = await supabase.from('invitations').select('id').eq('org_id', ws.org.id).eq('email', addr).is('accepted_at', null).is('revoked_at', null).gt('expires_at', new Date().toISOString()).limit(1);
  if (pending?.length) return { ok: false, error: 'That email already has an invitation waiting. Revoke it to send a new one.' };
  // At most 20 invitations a day per restaurant (stops the invite email being used for spam).
  const { count: today } = await supabase.from('invitations').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).gt('created_at', new Date(Date.now() - 86_400_000).toISOString());
  if ((today ?? 0) >= 20) return { ok: false, error: 'That’s 20 invitations today. Please try again tomorrow, or contact support@miseview.com.' };
  const token = randomBytes(32).toString('base64url');
  const { error } = await supabase.from('invitations').insert({
    org_id: ws.org.id, email: addr, role: r.data, token_hash: createHash('sha256').update(token).digest('hex'), invited_by: ws.user.id,
  });
  if (error) return { ok: false, error: error.code === '42501' ? 'You can’t invite that role.' : 'Could not create the invitation.' };
  const link = `${publicEnv.appUrl}/invite/${token}`;
  const org = escapeHtml(ws.org.name);
  // The subject never contains the (user-chosen) restaurant name.
  const emailed = await sendEmail(addr, 'You’re invited to join a team on MiseView',
    `${ws.user.fullName ?? 'Your team'} invited you to join ${ws.org.name} on MiseView as ${ROLE_NAME[r.data]}.\n\nAccept: ${link}\n\nThe link works for 7 days. If you weren’t expecting this, you can ignore it.`,
    `<p>${escapeHtml(ws.user.fullName ?? 'Your team')} invited you to join <strong>${org}</strong> on MiseView as ${ROLE_NAME[r.data]}.</p><p><a href="${link}">Accept the invitation</a></p><p style="color:#5d6878">The link works for 7 days. If you weren’t expecting this, you can ignore it.</p>`);
  revalidatePath('/team');
  return { ok: true, link, emailed };
}

export async function revokeInvite(id: string): Promise<Result> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') return { ok: false, error: 'Only owners and managers can cancel invitations.' };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: 'Invitation not found.' };
  const supabase = await createClient();
  // Managers cancel only what they could send: chef and employee invitations (the database enforces this too).
  let q = supabase.from('invitations').update({ revoked_at: new Date().toISOString() }).eq('id', id).eq('org_id', ws.org.id).is('accepted_at', null);
  if (ws.org.role === 'manager') q = q.in('role', ['chef', 'employee']);
  const { data, error } = await q.select('id');
  if (error || !data?.length) return { ok: false, error: 'Could not revoke it.' };
  revalidatePath('/team');
  return { ok: true };
}

/** Owner only: change someone else's role (not their own, never to owner here). */
export async function changeRole(userId: string, role: string): Promise<Result> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner') return { ok: false, error: 'Only the owner can change roles.' };
  const r = ROLE.safeParse(role);
  if (!z.uuid().safeParse(userId).success || !r.success) return { ok: false, error: 'Invalid change.' };
  if (userId === ws.user.id) return { ok: false, error: 'You can’t change your own role.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('memberships').update({ role: r.data }).eq('org_id', ws.org.id).eq('user_id', userId).neq('role', 'owner').select('role');
  if (error || !data?.length) return { ok: false, error: 'Could not change the role.' };
  revalidatePath('/team');
  return { ok: true, message: 'Role changed.' };
}

/** Owner removes someone; anyone can leave (except the last owner). */
export async function removeMember(userId: string): Promise<Result> {
  const ws = await requireWorkspace();
  if (!z.uuid().safeParse(userId).success) return { ok: false, error: 'Invalid member.' };
  const self = userId === ws.user.id;
  if (!self && ws.org.role !== 'owner') return { ok: false, error: 'Only the owner can remove people.' };
  const supabase = await createClient();
  if (!self) {
    // Owners can't remove another owner here (ownership changes go through support).
    const { data: target } = await supabase.from('memberships').select('role').eq('org_id', ws.org.id).eq('user_id', userId).maybeSingle();
    if (target?.role === 'owner') return { ok: false, error: 'Another owner can’t be removed here. Contact support@miseview.com to change ownership.' };
  }
  if (self && ws.org.role === 'owner') {
    const { count } = await supabase.from('memberships').select('user_id', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('role', 'owner');
    if ((count ?? 0) <= 1) return { ok: false, error: 'You’re the only owner, so you can’t leave. Delete the restaurant instead (Billing → Delete restaurant).' };
  }
  const { data, error } = await supabase.from('memberships').delete().eq('org_id', ws.org.id).eq('user_id', userId).select('user_id');
  if (error || !data?.length) return { ok: false, error: 'Could not remove them.' };
  revalidatePath('/team');
  return { ok: true };
}

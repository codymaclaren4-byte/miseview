'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireWorkspace } from '@/lib/workspace';
import { adminClient } from '@/lib/supabase/admin';
import { isAdmin } from '@/lib/errors/scrub';
import { BETA_MAX_RESTAURANTS } from '@/lib/billing/stripe';
import { auditPos as audit } from '@/lib/pos/audit';

const Input = z.object({ orgId: z.string().uuid(), beta: z.boolean() });

/** Founder only (ADMIN_EMAILS): mark or unmark a restaurant as a beta restaurant (at most 20). */
export async function setBeta(orgId: string, beta: boolean): Promise<{ ok: false; error: string } | undefined> {
  const ws = await requireWorkspace();
  if (!isAdmin(ws.user.email)) return { ok: false, error: 'Not allowed.' };
  const parsed = Input.safeParse({ orgId, beta });
  if (!parsed.success) return { ok: false, error: 'Invalid request.' };
  const db = adminClient();
  if (parsed.data.beta) {
    const { count } = await db.from('organizations').select('id', { count: 'exact', head: true }).eq('beta_tester', true).neq('id', parsed.data.orgId);
    if ((count ?? 0) >= BETA_MAX_RESTAURANTS) return { ok: false, error: `There are already ${BETA_MAX_RESTAURANTS} beta restaurants. Unmark one first.` };
  }
  const { error } = await db.from('organizations').update({ beta_tester: parsed.data.beta }).eq('id', parsed.data.orgId);
  if (error) return { ok: false, error: 'Couldn’t save. Please try again.' };
  await audit(parsed.data.orgId, ws.user.id, parsed.data.beta ? 'admin.beta_marked' : 'admin.beta_unmarked', {});
  revalidatePath('/admin/beta');
}

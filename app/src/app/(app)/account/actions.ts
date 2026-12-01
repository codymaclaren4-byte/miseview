'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireWorkspace, ORG_COOKIE } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { adminClient } from '@/lib/supabase/admin';
import { stripeClient } from '@/lib/billing/stripe';
import { reportError } from '@/lib/errors/report';
import { removeFiles } from '@/lib/account/files';

type Result = { ok: false; error: string } | undefined;

/** Owner only. Cancels billing, then permanently deletes the restaurant, its data and files. */
export async function deleteRestaurant(confirmName: string): Promise<Result> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner') return { ok: false, error: 'Only the owner can delete the restaurant.' };
  if (confirmName.trim() !== ws.org.name.trim()) return { ok: false, error: 'Type the restaurant’s name exactly to confirm.' };
  const db = adminClient();
  const { data: sub } = await db.from('subscriptions').select('stripe_subscription_id, status').eq('org_id', ws.org.id).maybeSingle();
  const stripe = stripeClient();
  if (sub?.stripe_subscription_id && !['canceled', 'incomplete_expired'].includes(sub.status)) {
    if (!stripe) return { ok: false, error: 'Billing can’t be reached right now, so nothing was deleted. Please try again later.' };
    try { await stripe.subscriptions.cancel(sub.stripe_subscription_id); } catch (e) {
      await reportError('account', 'delete-restaurant/cancel', e);
      return { ok: false, error: 'Couldn’t cancel billing, so nothing was deleted. Please try again or contact support@miseview.com.' };
    }
  }
  try { await removeFiles('invoices', ws.org.id); await removeFiles('imports', ws.org.id); } catch (e) { await reportError('account', 'delete-restaurant/files', e); }
  // The owner's own access deletes it (row-level security allows only owners); everything else cascades.
  const supabase = await createClient();
  const { data, error } = await supabase.from('organizations').delete().eq('id', ws.org.id).select('id');
  if (error || !data?.length) {
    await reportError('account', 'delete-restaurant', error ?? new Error('not deleted'));
    return { ok: false, error: 'Couldn’t delete the restaurant. Billing was cancelled; please contact support@miseview.com.' };
  }
  (await cookies()).delete(ORG_COOKIE);
  redirect('/onboarding?deleted=1');
}

/** Delete your own login. Not possible while you're the only owner of a restaurant (delete it or hand it over first). */
export async function deleteMyLogin(confirm: string): Promise<Result> {
  const ws = await requireWorkspace();
  if (confirm.trim().toUpperCase() !== 'DELETE') return { ok: false, error: 'Type DELETE to confirm.' };
  const db = adminClient();
  const { data: owned } = await db.from('memberships').select('org_id, organizations(name)').eq('user_id', ws.user.id).eq('role', 'owner');
  for (const o of owned ?? []) {
    const { count } = await db.from('memberships').select('user_id', { count: 'exact', head: true }).eq('org_id', o.org_id).eq('role', 'owner');
    if ((count ?? 0) <= 1) {
      const name = (o.organizations as unknown as { name: string } | null)?.name ?? 'a restaurant';
      return { ok: false, error: `You’re the only owner of ${name}. Delete that restaurant first (or ask support to transfer it), then delete your login.` };
    }
  }
  const { error } = await db.auth.admin.deleteUser(ws.user.id);
  if (error) { await reportError('account', 'delete-login', error); return { ok: false, error: 'Couldn’t delete your login. Please contact support@miseview.com.' }; }
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect('/login?notice=account-deleted');
}

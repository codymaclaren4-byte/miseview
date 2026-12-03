'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireWorkspace, ORG_COOKIE } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { adminClient } from '@/lib/supabase/admin';
import type Stripe from 'stripe';
import { stripeClient } from '@/lib/billing/stripe';
import { reportError } from '@/lib/errors/report';
import { removeFiles } from '@/lib/account/files';
import { revokeToken, squareConfig } from '@/lib/pos/square';
import { accessToken } from '@/lib/pos/sync';

type Result = { ok: false; error: string } | undefined;

/**
 * Stop every charge for this Stripe customer: cancel each subscription that isn't already over (not only the one we
 * know about) and expire any checkout page still open, so nothing can start billing after the restaurant is gone.
 */
async function stopAllBilling(stripe: Stripe, customer: string | null, knownSub: string | null) {
  const subs = customer ? (await stripe.subscriptions.list({ customer, status: 'all', limit: 100 })).data : [];
  const ids = new Set(subs.filter((x) => !['canceled', 'incomplete_expired'].includes(x.status)).map((x) => x.id));
  if (knownSub && !subs.some((x) => x.id === knownSub)) {
    const k = await stripe.subscriptions.retrieve(knownSub);
    if (!['canceled', 'incomplete_expired'].includes(k.status)) ids.add(k.id);
  }
  for (const id of ids) await stripe.subscriptions.cancel(id);
  if (customer) {
    const open = (await stripe.checkout.sessions.list({ customer, status: 'open', limit: 100 })).data;
    for (const cs of open) await stripe.checkout.sessions.expire(cs.id);
  }
}

/** Owner only. Cancels billing, then permanently deletes the restaurant, its data and files. */
export async function deleteRestaurant(confirmName: string): Promise<Result> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner') return { ok: false, error: 'Only the owner can delete the restaurant.' };
  if (confirmName.trim() !== ws.org.name.trim()) return { ok: false, error: 'Type the restaurant’s name exactly to confirm.' };
  const db = adminClient();
  const { data: sub } = await db.from('subscriptions').select('stripe_customer_id, stripe_subscription_id').eq('org_id', ws.org.id).maybeSingle();
  if (sub?.stripe_customer_id || sub?.stripe_subscription_id) {
    const stripe = stripeClient();
    if (!stripe) return { ok: false, error: 'Billing can’t be reached right now, so nothing was deleted. Please try again later.' };
    try { await stopAllBilling(stripe, sub.stripe_customer_id, sub.stripe_subscription_id); } catch (e) {
      await reportError('account', 'delete-restaurant/cancel', e);
      return { ok: false, error: 'Couldn’t cancel billing, so nothing was deleted. Please try again or contact support@miseview.com.' };
    }
  }
  // A connected Square account: remove MiseView's access there too (only this token if another restaurant shares it).
  const cfg = squareConfig();
  const { data: sq } = await db.from('pos_connections').select('id, merchant_id').eq('org_id', ws.org.id).eq('provider', 'square').maybeSingle();
  if (sq && cfg) {
    try {
      const { count } = await db.from('pos_connections').select('id', { count: 'exact', head: true }).eq('merchant_id', sq.merchant_id).neq('id', sq.id);
      await revokeToken(cfg, await accessToken(cfg, sq.id), (count ?? 0) > 0);
    } catch (e) { await reportError('account', 'delete-restaurant/square', e); }
  }
  // The owner's own access deletes it (row-level security allows only owners); everything else cascades.
  const supabase = await createClient();
  const { data, error } = await supabase.from('organizations').delete().eq('id', ws.org.id).select('id');
  if (error || !data?.length) {
    await reportError('account', 'delete-restaurant', error ?? new Error('not deleted'));
    return { ok: false, error: 'Couldn’t delete the restaurant. Billing was cancelled; please contact support@miseview.com.' };
  }
  // Stored files go after the data, so a failure here never leaves a restaurant without its invoice images.
  // Any leftover is reported to the admin error log to be removed by hand.
  for (const bucket of ['invoices', 'imports']) {
    try { await removeFiles(bucket, ws.org.id); } catch (e) { await reportError('account', `delete-restaurant/files/${bucket}`, e); }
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

/** Turn your own Monday recap email on or off (your profile only; row-level security enforces that). */
export async function setRecapEmail(on: boolean): Promise<Result> {
  if (typeof on !== 'boolean') return { ok: false, error: 'Something went wrong. Please try again.' };
  const ws = await requireWorkspace();
  const supabase = await createClient();
  const { error } = await supabase.from('profiles').update({ weekly_recap_email: on }).eq('id', ws.user.id);
  if (error) {
    await reportError('account', 'recap-email', error);
    return { ok: false, error: 'Couldn’t save that. Please try again.' };
  }
}

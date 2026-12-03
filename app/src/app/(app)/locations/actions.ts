'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { TIMEZONES } from '@/lib/timezones';
import { stripeClient, syncQuantity } from '@/lib/billing/stripe';
import { auditPos as audit } from '@/lib/pos/audit';

type Result = { ok: true; message?: string } | { ok: false; error: string };
const Loc = z.object({
  name: z.string().trim().min(1, 'Name the location.').max(120, 'Use 120 characters or fewer.'),
  address: z.string().trim().max(300).default(''),
  timezone: z.enum(TIMEZONES.map((t) => t.id) as [string, ...string[]], { message: 'Choose a time zone.' }),
});

/** Billing follows the number of open locations: an added one is invoiced and charged now (prorated), a closed one leaves a credit. Never blocks the change itself. */
async function rebill(orgId: string): Promise<string> {
  const stripe = stripeClient();
  if (!stripe) return '';
  try { await syncQuantity(stripe, orgId); return ''; } catch (e) {
    console.error('location billing sync failed', e instanceof Error ? e.message : '');
    return ' Billing will update shortly.';
  }
}

/** Owner only (it changes the bill). */
export async function addLocation(input: z.input<typeof Loc>): Promise<Result> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner') return { ok: false, error: 'Only the owner can add a location (it changes the bill).' };
  const p = Loc.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the details.' };
  const supabase = await createClient();
  const { count } = await supabase.from('locations').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id);
  if ((count ?? 0) >= 50) return { ok: false, error: 'That’s 50 locations. Contact support to add more.' };
  const { error } = await supabase.from('locations').insert({ org_id: ws.org.id, name: p.data.name, address: p.data.address || null, timezone: p.data.timezone });
  if (error) return { ok: false, error: 'Could not add the location.' };
  await audit(ws.org.id, ws.user.id, 'billing.location_added', { name: p.data.name });
  const note = await rebill(ws.org.id);
  revalidatePath('/locations'); revalidatePath('/billing');
  return { ok: true, message: `Location added.${note}` };
}

/** Owners and managers can rename or fix the address / time zone. */
export async function updateLocation(id: string, input: z.input<typeof Loc>): Promise<Result> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') return { ok: false, error: 'Only owners and managers can edit locations.' };
  const p = Loc.safeParse(input);
  if (!z.uuid().safeParse(id).success || !p.success) return { ok: false, error: p.success ? 'Location not found.' : p.error.issues[0]?.message ?? 'Check the details.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('locations').update({ name: p.data.name, address: p.data.address || null, timezone: p.data.timezone }).eq('id', id).eq('org_id', ws.org.id).select('id');
  if (error || !data?.length) return { ok: false, error: 'Could not save the location.' };
  revalidatePath('/locations');
  return { ok: true, message: 'Saved.' };
}

/** Owner only. Closing keeps all its history; it just stops being billed and stops receiving POS sales. */
export async function setLocationOpen(id: string, open: boolean): Promise<Result> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner') return { ok: false, error: 'Only the owner can open or close a location (it changes the bill).' };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: 'Location not found.' };
  const supabase = await createClient();
  if (!open) {
    const { count } = await supabase.from('locations').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('active', true);
    if ((count ?? 0) <= 1) return { ok: false, error: 'This is your only open location. To stop using MiseView, cancel in Billing instead.' };
  }
  const { data, error } = await supabase.from('locations').update({ active: open }).eq('id', id).eq('org_id', ws.org.id).select('name');
  if (error || !data?.length) return { ok: false, error: 'Could not change the location.' };
  await audit(ws.org.id, ws.user.id, open ? 'billing.location_reopened' : 'billing.location_closed', { name: data[0].name });
  const note = await rebill(ws.org.id);
  revalidatePath('/locations'); revalidatePath('/billing'); revalidatePath('/sales/connect');
  return { ok: true, message: `${open ? 'Reopened' : 'Closed'}.${note}` };
}

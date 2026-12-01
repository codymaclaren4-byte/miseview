'use server';

import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { adminClient } from '@/lib/supabase/admin';
import { authorizeUrl, listLocations, revokeToken, squareConfig, SQUARE_STATE_COOKIE } from '@/lib/pos/square';
import { toastLogin, toastOrdersForDay, toastRestaurantName, ToastError } from '@/lib/pos/toast';
import { toastDate, toastHost } from '@/core/toast';
import { localDate } from '@/core/pos';
import { seal } from '@/lib/pos/seal';
import { auditPos } from '@/lib/pos/audit';
import { accessToken, syncOrg, toastSession, type Provider } from '@/lib/pos/sync';

type Result = { ok: true; message?: string } | { ok: false; error: string };
const PROVIDERS = ['toast', 'clover', 'lightspeed', 'spoton', 'revel', 'touchbistro', 'heartland', 'other'] as const;
const POS = z.enum(['square', 'toast']);

async function manager() {
  const ws = await requireWorkspace();
  return ws.org.role === 'owner' || ws.org.role === 'manager' ? ws : null;
}
const refresh = () => { revalidatePath('/sales/connect'); revalidatePath('/sales'); revalidatePath('/pnl'); revalidatePath('/menu'); };

/** Sends the owner/manager to Square to approve read-only access. The state cookie ties the return trip to this org. */
export async function startSquareConnect(): Promise<Result> {
  const ws = await manager();
  if (!ws) return { ok: false, error: 'Only owners and managers can connect a POS.' };
  const cfg = squareConfig();
  if (!cfg) return { ok: false, error: 'Square isn’t available on this MiseView server yet.' };
  const state = randomBytes(24).toString('base64url');
  (await cookies()).set(SQUARE_STATE_COOKIE, `${state}.${ws.org.id}`, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api/pos/square', maxAge: 600,
  });
  redirect(authorizeUrl(cfg, state));
}

const ToastKey = z.object({
  host: z.string().trim().min(1, 'Paste the API access URL.').max(300),
  clientId: z.string().trim().min(8, 'Paste the client ID.').max(200).regex(/^[A-Za-z0-9._-]+$/, 'The client ID has unexpected characters. Copy it again.'),
  clientSecret: z.string().trim().min(8, 'Paste the client secret.').max(500).regex(/^\S+$/, 'The client secret can’t contain spaces. Copy it again.'),
});

/** Saves a restaurant's Toast Standard API access key after checking it with Toast. The secret is encrypted and never shown again. */
export async function saveToastKey(input: z.input<typeof ToastKey>): Promise<Result> {
  const ws = await manager();
  if (!ws) return { ok: false, error: 'Only owners and managers can connect a POS.' };
  const p = ToastKey.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the access key.' };
  const host = toastHost(p.data.host);
  if (!host) return { ok: false, error: 'That API access URL isn’t a Toast address. In Toast Web, use “Copy API Access URL” and paste it here.' };
  const creds = { host, clientId: p.data.clientId, clientSecret: p.data.clientSecret };
  let login;
  try { login = await toastLogin(creds); } catch (e) {
    if (e instanceof ToastError && (e.status === 401 || e.status === 403 || e.status === 400)) return { ok: false, error: 'Toast didn’t accept this client ID and secret. Copy both again from Toast Web (Integrations → Toast API access → Manage credentials).' };
    return { ok: false, error: 'Couldn’t reach Toast at that address. Check the API access URL and try again.' };
  }
  const db = adminClient();
  const { data: prev } = await db.from('pos_connections').select('id, merchant_id').eq('org_id', ws.org.id).eq('provider', 'toast').maybeSingle();
  const { data: conn, error } = await db.from('pos_connections').upsert({
    ...(prev ? { id: prev.id } : {}), org_id: ws.org.id, provider: 'toast', merchant_id: creds.clientId, merchant_name: 'Toast',
    status: 'active', last_error: null, connected_by: ws.user.id, updated_at: new Date().toISOString(),
  }, { onConflict: 'org_id,provider' }).select('id').single();
  if (error || !conn) return { ok: false, error: 'Could not save the Toast connection. Please try again.' };
  const { error: tErr } = await db.from('pos_tokens').upsert({
    connection_id: conn.id, access_token_enc: seal(JSON.stringify(creds)), refresh_token_enc: seal(login.token), expires_at: login.expiresAt, updated_at: new Date().toISOString(),
  });
  if (tErr) return { ok: false, error: 'Could not save the Toast connection. Please try again.' };
  await auditPos(ws.org.id, ws.user.id, prev ? 'pos.key_replaced' : 'pos.connected', { provider: 'toast' });
  refresh();
  return { ok: true, message: 'Toast accepted the key. Now enter each location’s ID below.' };
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Which POS location feeds a MiseView location (null = none). Checked with the POS before anything changes. */
export async function linkLocation(provider: Provider, locationId: string, externalId: string | null): Promise<Result> {
  const ws = await manager();
  if (!ws) return { ok: false, error: 'Only owners and managers can do this.' };
  const pv = POS.safeParse(provider);
  const ext = externalId?.trim() || null;
  if (!pv.success || !z.uuid().safeParse(locationId).success || (ext !== null && ext.length > 200)) return { ok: false, error: 'Invalid location.' };
  if (pv.data === 'toast' && ext && !GUID.test(ext)) return { ok: false, error: 'A Toast location ID looks like 1a2b3c4d-1234-5678-9abc-1234567890ab. Copy it from the email Toast sent when the key was created.' };
  const supabase = await createClient();
  const [{ data: loc }, { data: conn }, { data: org }] = await Promise.all([
    supabase.from('locations').select('id, timezone').eq('id', locationId).eq('org_id', ws.org.id).maybeSingle(),
    supabase.from('pos_connections').select('id').eq('org_id', ws.org.id).eq('provider', pv.data).maybeSingle(),
    supabase.from('organizations').select('timezone').eq('id', ws.org.id).single(),
  ]);
  const label = pv.data === 'toast' ? 'Toast' : 'Square';
  if (!loc || !conn) return { ok: false, error: `Connect ${label} first.` };
  const db = adminClient();
  const { data: current } = await db.from('pos_location_links').select('external_location_id').eq('connection_id', conn.id).eq('location_id', locationId).maybeSingle();
  if ((current?.external_location_id ?? null) === ext) return { ok: true };
  if (ext) {
    // One POS per location: say so before asking the other POS anything.
    const { data: other } = await db.from('pos_location_links').select('pos_connections(provider)').eq('location_id', locationId).neq('connection_id', conn.id).maybeSingle();
    const otherName = (other?.pos_connections as unknown as { provider: string } | null)?.provider;
    if (other) return { ok: false, error: `This location is linked to ${otherName === 'toast' ? 'Toast' : 'Square'}. Unlink it there first (its sales so far stay).` };
  }

  // Check the new location with the POS before touching the current link.
  let found: { id: string; name: string | null } | null = null;
  if (ext) {
    if (pv.data === 'square') {
      const cfg = squareConfig();
      if (!cfg) return { ok: false, error: 'Square isn’t available on this MiseView server yet.' };
      let l;
      try { l = (await listLocations(cfg, await accessToken(cfg, conn.id))).find((x) => x.id === ext); } catch { return { ok: false, error: 'Couldn’t reach Square. Please try again.' }; }
      if (!l) return { ok: false, error: 'That Square location wasn’t found in the connected account.' };
      found = { id: l.id, name: l.name ?? null };
    } else {
      try {
        const { creds, token } = await toastSession(conn.id);
        const day = localDate(new Date().toISOString(), loc.timezone || org?.timezone || 'America/New_York')!;
        await toastOrdersForDay(creds.host, token, ext, toastDate(day)); // proves the key can read this location's orders
        found = { id: ext.toLowerCase(), name: await toastRestaurantName(creds.host, token, ext) };
      } catch (e) {
        if (e instanceof ToastError && (e.status === 401 || e.status === 403)) return { ok: false, error: 'Toast didn’t allow reading orders for that location ID. Check the ID, and that the key includes this location and the “orders:read” scope.' };
        return { ok: false, error: 'Couldn’t reach Toast. Please try again.' };
      }
    }
    const { data: taken } = await db.from('pos_location_links').select('location_id').eq('connection_id', conn.id).eq('external_location_id', found.id).maybeSingle();
    if (taken) return { ok: false, error: `That ${label} location already feeds another MiseView location. Unlink it there first.` };
  }
  await db.from('pos_location_links').delete().eq('connection_id', conn.id).eq('location_id', locationId);
  // Re-pointed to a DIFFERENT location of the same POS: the old location's synced sales aren't this location's, so they go.
  // A plain unlink keeps them (they're still this location's real sales).
  const repointed = !!current && !!found && current.external_location_id !== found.id;
  if (repointed) await db.from('sales_imports').delete().eq('org_id', ws.org.id).eq('location_id', locationId).eq('source', pv.data);
  if (found) {
    const { error } = await db.from('pos_location_links').insert({ connection_id: conn.id, org_id: ws.org.id, location_id: locationId, external_location_id: found.id, external_location_name: found.name });
    if (error) return { ok: false, error: `Could not save that. Please enter the ${label} location again.` };
    await db.from('pos_connections').update({ synced_through: null }).eq('id', conn.id); // pull its history on the next sync
  }
  await auditPos(ws.org.id, ws.user.id, found ? 'pos.location_linked' : 'pos.location_unlinked', { provider: pv.data, location_id: locationId, external_location_id: found?.id ?? null, removed_synced_sales: repointed });
  refresh();
  return { ok: true, message: found ? `Linked${found.name ? ` to ${found.name}` : ''}. Sales will sync next.` : 'Unlinked.' };
}

export async function syncNow(): Promise<Result> {
  const ws = await manager();
  if (!ws) return { ok: false, error: 'Only owners and managers can do this.' };
  const r = await syncOrg(ws.org.id, { budgetMs: 18_000, forceMenu: true });
  refresh();
  if (!r.ok) return r;
  const skipped = r.skippedFileDays ? ` ${r.skippedFileDays} day${r.skippedFileDays === 1 ? ' was' : 's were'} skipped because you already uploaded a file for ${r.skippedFileDays === 1 ? 'it' : 'them'}.` : '';
  const more = r.partial ? ' Still catching up on older days: click Sync now again, or it continues automatically.' : '';
  const added = r.menuAdded ? ` ${r.menuAdded} new menu item${r.menuAdded === 1 ? '' : 's'} added (they need details on the Menu page).` : '';
  const menu = r.menuPrices ? ` ${r.menuPrices} menu price${r.menuPrices === 1 ? '' : 's'} updated.` : '';
  return { ok: true, message: `Synced through ${r.through}: ${r.changedDays} day${r.changedDays === 1 ? '' : 's'} updated.${skipped}${added}${menu}${more}` };
}

/** Removes the connection and forgets its keys. Sales already imported stay. */
export async function disconnectPos(provider: Provider): Promise<Result> {
  const ws = await manager();
  if (!ws) return { ok: false, error: 'Only owners and managers can do this.' };
  const pv = POS.safeParse(provider);
  if (!pv.success) return { ok: false, error: 'Unknown POS.' };
  const supabase = await createClient();
  const { data: conn } = await supabase.from('pos_connections').select('id, merchant_id').eq('org_id', ws.org.id).eq('provider', pv.data).maybeSingle();
  if (!conn) return { ok: true };
  const cfg = squareConfig();
  if (pv.data === 'square' && cfg) {
    try {
      // Another restaurant on this MiseView server using the same Square account keeps its access.
      const { count } = await adminClient().from('pos_connections').select('id', { count: 'exact', head: true }).eq('merchant_id', conn.merchant_id).neq('id', conn.id);
      await revokeToken(cfg, await accessToken(cfg, conn.id), (count ?? 0) > 0);
    } catch (e) { console.error('square revoke failed', e instanceof Error ? e.message : ''); }
  }
  const { error } = await adminClient().from('pos_connections').delete().eq('id', conn.id).eq('org_id', ws.org.id);
  if (error) return { ok: false, error: 'Could not disconnect. Please try again.' };
  await auditPos(ws.org.id, ws.user.id, 'pos.disconnected', { provider: pv.data });
  refresh();
  return { ok: true };
}

/** Turns automatic menu price updates from the POS on or off. */
export async function setAutoMenuPrices(provider: Provider, on: boolean): Promise<Result> {
  const ws = await manager();
  if (!ws) return { ok: false, error: 'Only owners and managers can do this.' };
  const pv = POS.safeParse(provider);
  if (!pv.success) return { ok: false, error: 'Unknown POS.' };
  const { error } = await adminClient().from('pos_connections').update({ auto_menu_prices: on === true }).eq('org_id', ws.org.id).eq('provider', pv.data);
  if (error) return { ok: false, error: 'Could not save that.' };
  await auditPos(ws.org.id, ws.user.id, 'pos.auto_menu_prices', { provider: pv.data, on: on === true });
  revalidatePath('/sales/connect');
  return { ok: true };
}

export async function requestIntegration(provider: string): Promise<Result> {
  const ws = await manager();
  if (!ws) return { ok: false, error: 'Only owners and managers can do this.' };
  const p = z.enum(PROVIDERS).safeParse(provider);
  if (!p.success) return { ok: false, error: 'Unknown POS.' };
  const supabase = await createClient();
  const { error } = await supabase.from('integration_requests').insert({ org_id: ws.org.id, provider: p.data });
  if (error && error.code !== '23505') return { ok: false, error: 'Could not save that.' };
  revalidatePath('/sales/connect');
  return { ok: true };
}

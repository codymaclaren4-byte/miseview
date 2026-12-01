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
import { auditPos } from '@/lib/pos/audit';
import { accessToken, syncOrg } from '@/lib/pos/sync';

type Result = { ok: true; message?: string } | { ok: false; error: string };
const PROVIDERS = ['toast', 'clover', 'lightspeed', 'spoton', 'revel', 'touchbistro', 'heartland', 'other'] as const;

async function manager() {
  const ws = await requireWorkspace();
  return ws.org.role === 'owner' || ws.org.role === 'manager' ? ws : null;
}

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

/** Which Square location feeds a MiseView location (null = none). The Square location must belong to the connected account. */
export async function linkSquareLocation(locationId: string, externalId: string | null): Promise<Result> {
  const ws = await manager();
  if (!ws) return { ok: false, error: 'Only owners and managers can do this.' };
  if (!z.uuid().safeParse(locationId).success || (externalId !== null && (externalId.length < 1 || externalId.length > 200))) return { ok: false, error: 'Invalid location.' };
  const cfg = squareConfig();
  if (!cfg) return { ok: false, error: 'Square isn’t available on this MiseView server yet.' };
  const supabase = await createClient();
  const [{ data: loc }, { data: conn }] = await Promise.all([
    supabase.from('locations').select('id').eq('id', locationId).eq('org_id', ws.org.id).maybeSingle(),
    supabase.from('pos_connections').select('id').eq('org_id', ws.org.id).eq('provider', 'square').maybeSingle(),
  ]);
  if (!loc || !conn) return { ok: false, error: 'Connect Square first.' };
  const db = adminClient();
  const { data: current } = await db.from('pos_location_links').select('external_location_id').eq('connection_id', conn.id).eq('location_id', locationId).maybeSingle();
  if ((current?.external_location_id ?? null) === externalId) return { ok: true };
  // Check the new Square location before touching the current link.
  let ext: { id: string; name?: string } | undefined;
  if (externalId) {
    try { ext = (await listLocations(cfg, await accessToken(cfg, conn.id))).find((l) => l.id === externalId); } catch { return { ok: false, error: 'Couldn’t reach Square. Please try again.' }; }
    if (!ext) return { ok: false, error: 'That Square location wasn’t found in the connected account.' };
    const { data: taken } = await db.from('pos_location_links').select('location_id').eq('connection_id', conn.id).eq('external_location_id', ext.id).maybeSingle();
    if (taken) return { ok: false, error: 'That Square location already feeds another MiseView location. Unlink it there first.' };
  }
  await db.from('pos_location_links').delete().eq('connection_id', conn.id).eq('location_id', locationId);
  // Sales synced from the old Square location belonged to it: remove them so nothing is counted twice.
  if (current) await db.from('sales_imports').delete().eq('org_id', ws.org.id).eq('location_id', locationId).eq('source', 'square');
  if (ext) {
    const { error } = await db.from('pos_location_links').insert({ connection_id: conn.id, org_id: ws.org.id, location_id: locationId, external_location_id: ext.id, external_location_name: ext.name ?? null });
    if (error) return { ok: false, error: 'Could not save that. Please choose the Square location again.' };
    await db.from('pos_connections').update({ synced_through: null }).eq('id', conn.id); // pull its history on the next sync
  }
  await auditPos(ws.org.id, ws.user.id, ext ? 'pos.location_linked' : 'pos.location_unlinked', { location_id: locationId, external_location_id: ext?.id ?? null, removed_synced_sales: !!current });
  revalidatePath('/sales/connect'); revalidatePath('/sales'); revalidatePath('/pnl');
  return { ok: true };
}

export async function syncSquareNow(): Promise<Result> {
  const ws = await manager();
  if (!ws) return { ok: false, error: 'Only owners and managers can do this.' };
  const r = await syncOrg(ws.org.id, { budgetMs: 18_000, forceMenu: true });
  revalidatePath('/sales'); revalidatePath('/sales/connect'); revalidatePath('/pnl'); revalidatePath('/menu');
  if (!r.ok) return r;
  const skipped = r.skippedFileDays ? ` ${r.skippedFileDays} day${r.skippedFileDays === 1 ? ' was' : 's were'} skipped because you already uploaded a file for ${r.skippedFileDays === 1 ? 'it' : 'them'}.` : '';
  const more = r.partial ? ' Still catching up on older days: click Sync now again, or it continues automatically.' : '';
  const menu = r.menuPrices ? ` ${r.menuPrices} menu price${r.menuPrices === 1 ? '' : 's'} updated from Square.` : '';
  return { ok: true, message: `Synced through ${r.through}: ${r.changedDays} day${r.changedDays === 1 ? '' : 's'} updated.${skipped}${menu}${more}` };
}

/** Removes MiseView’s access at Square and forgets the tokens. Sales already imported stay. */
export async function disconnectSquare(): Promise<Result> {
  const ws = await manager();
  if (!ws) return { ok: false, error: 'Only owners and managers can do this.' };
  const supabase = await createClient();
  const { data: conn } = await supabase.from('pos_connections').select('id, merchant_id').eq('org_id', ws.org.id).eq('provider', 'square').maybeSingle();
  if (!conn) return { ok: true };
  const cfg = squareConfig();
  if (cfg) {
    try {
      // Another restaurant on this MiseView server using the same Square account keeps its access.
      const { count } = await adminClient().from('pos_connections').select('id', { count: 'exact', head: true }).eq('merchant_id', conn.merchant_id).neq('id', conn.id);
      await revokeToken(cfg, await accessToken(cfg, conn.id), (count ?? 0) > 0);
    } catch (e) { console.error('square revoke failed', e instanceof Error ? e.message : ''); }
  }
  const { error } = await adminClient().from('pos_connections').delete().eq('id', conn.id).eq('org_id', ws.org.id);
  if (error) return { ok: false, error: 'Could not disconnect. Please try again.' };
  await auditPos(ws.org.id, ws.user.id, 'pos.disconnected', { provider: 'square' });
  revalidatePath('/sales/connect'); revalidatePath('/sales');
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

/** Turns automatic menu price updates from Square on or off. */
export async function setAutoMenuPrices(on: boolean): Promise<Result> {
  const ws = await manager();
  if (!ws) return { ok: false, error: 'Only owners and managers can do this.' };
  const { error } = await adminClient().from('pos_connections').update({ auto_menu_prices: on === true }).eq('org_id', ws.org.id).eq('provider', 'square');
  if (error) return { ok: false, error: 'Could not save that.' };
  await auditPos(ws.org.id, ws.user.id, 'pos.auto_menu_prices', { on: on === true });
  revalidatePath('/sales/connect');
  return { ok: true };
}

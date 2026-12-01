import 'server-only';
// Pulls sales from a connected POS into sales_imports/sales_lines (source 'square'), one import per location per day.
// - A day already imported from a file is skipped (the file wins; nothing is counted twice).
// - A day whose data hasn't changed is left alone, so frozen P&L weeks don't get false "newer data" warnings.
// - Runs with the service role: callers must have checked the user's role, or be a trusted job.
import { createHash } from 'node:crypto';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAllData } from '@/lib/supabase/paging';
import { dbNum } from '@/lib/supabase/numeric';
import { Decimal } from '@/core/decimal';
import { aggregateSquareOrders, dayCanonical, daysBetween, localDate, syncRange, utcWindow } from '@/core/pos';
import { refreshToken, searchOrders, squareConfig, SquareError, type SquareConfig } from './square';
import { seal, unseal } from './seal';

export type SyncResult = { ok: true; days: number; changedDays: number; skippedFileDays: number; through: string } | { ok: false; error: string };

const STALE_MS = 6 * 60 * 60 * 1000;

/** Valid access token for a connection, refreshed when it expires within 3 days. */
export async function accessToken(cfg: SquareConfig, connectionId: string): Promise<string> {
  const db = adminClient();
  const { data: tok } = await db.from('pos_tokens').select('access_token_enc, refresh_token_enc, expires_at').eq('connection_id', connectionId).single();
  if (!tok) throw new SquareError('No token stored.', 401, 'UNAUTHORIZED');
  const soon = Date.now() + 3 * 24 * 3600 * 1000;
  if (tok.expires_at && new Date(tok.expires_at).getTime() > soon) return unseal(tok.access_token_enc);
  const r = await refreshToken(cfg, unseal(tok.refresh_token_enc));
  await db.from('pos_tokens').update({
    access_token_enc: seal(r.access_token), refresh_token_enc: seal(r.refresh_token || unseal(tok.refresh_token_enc)),
    expires_at: r.expires_at ?? null, updated_at: new Date().toISOString(),
  }).eq('connection_id', connectionId);
  return r.access_token;
}

export function isStale(lastSyncAt: string | null): boolean {
  return !lastSyncAt || Date.now() - new Date(lastSyncAt).getTime() > STALE_MS;
}

export async function syncOrg(orgId: string): Promise<SyncResult> {
  const cfg = squareConfig();
  if (!cfg) return { ok: false, error: 'Square isn’t set up on this MiseView server yet.' };
  const db = adminClient();
  const { data: conn } = await db.from('pos_connections').select('id, status, synced_through').eq('org_id', orgId).eq('provider', 'square').maybeSingle();
  if (!conn) return { ok: false, error: 'Square isn’t connected.' };
  if (conn.status !== 'active') return { ok: false, error: 'Square needs to be reconnected.' };

  // One sync at a time per connection (a stuck claim expires after 10 minutes).
  const cutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { data: claimed } = await db.from('pos_connections').update({ sync_started_at: new Date().toISOString() })
    .eq('id', conn.id).or(`sync_started_at.is.null,sync_started_at.lt.${cutoff}`).select('id');
  if (!claimed?.length) return { ok: false, error: 'A sync is already running. Try again in a few minutes.' };

  try {
    const [{ data: org }, { data: links }] = await Promise.all([
      db.from('organizations').select('timezone').eq('id', orgId).single(),
      db.from('pos_location_links').select('location_id, external_location_id, external_location_name').eq('connection_id', conn.id),
    ]);
    if (!links?.length) return await finish(conn.id, { ok: false, error: 'Choose which Square location feeds each MiseView location first.' });
    const tz = org?.timezone ?? 'America/New_York';
    const today = localDate(new Date().toISOString(), tz)!;
    const { from, to } = syncRange(today, conn.synced_through);
    const token = await accessToken(cfg, conn.id);

    // Matching, as for file imports: remembered POS names first, then exact menu names.
    const [{ data: aliases }, { data: menu }, { data: settings }] = await Promise.all([
      fetchAllData((a, b) => db.from('menu_item_aliases').select('alias_key, menu_item_id').eq('org_id', orgId).order('alias_key').range(a, b)),
      fetchAllData((a, b) => db.from('menu_items').select('id, name_key').eq('org_id', orgId).order('id').range(a, b)),
      fetchAllData((a, b) => db.from('sales_item_settings').select('item_key').eq('org_id', orgId).order('item_key').range(a, b)),
    ]);
    const byAlias = new Map((aliases ?? []).map((a) => [a.alias_key, a.menu_item_id]));
    const byName = new Map((menu ?? []).map((m) => [m.name_key, m.id]));
    const marked = new Set((settings ?? []).map((s) => s.item_key));

    let changedDays = 0, skippedFileDays = 0;
    for (const link of links) {
      const w = utcWindow(from, to);
      const orders = await searchOrders(cfg, token, link.external_location_id, w.start, w.end);
      const days = aggregateSquareOrders(orders, { timeZone: tz, from, to });

      const { data: existing } = await db.from('sales_imports').select('id, source, file_sha256, period_start, period_end')
        .eq('org_id', orgId).eq('location_id', link.location_id).lte('period_start', to).gte('period_end', from);
      const fileDays = new Set<string>();
      const squareByDay = new Map<string, { id: string; sha: string }[]>();
      for (const e of existing ?? []) {
        if (e.source === 'file') for (const d of daysBetween(e.period_start, e.period_end)) fileDays.add(d);
        else squareByDay.set(e.period_start, [...(squareByDay.get(e.period_start) ?? []), { id: e.id, sha: e.file_sha256 }]);
      }

      for (const day of daysBetween(from, to)) {
        const old = squareByDay.get(day) ?? [];
        if (fileDays.has(day)) {
          if (days.has(day)) skippedFileDays++;
          if (old.length) await db.from('sales_imports').delete().in('id', old.map((o) => o.id)).eq('org_id', orgId);
          continue;
        }
        const lines = days.get(day) ?? [];
        const sha = createHash('sha256').update(`square|${link.location_id}|${day}|${dayCanonical(lines)}`).digest('hex');
        if (old.length === 1 && old[0].sha === sha) continue; // unchanged
        if (!lines.length) {
          if (old.length) { await db.from('sales_imports').delete().in('id', old.map((o) => o.id)).eq('org_id', orgId); changedDays++; }
          continue;
        }
        const net = lines.reduce((s, l) => s.plus(l.net), new Decimal(0));
        const { data: imp, error } = await db.from('sales_imports').insert({
          org_id: orgId, location_id: link.location_id, source: 'square', file_name: `Square · ${(link.external_location_name ?? 'location').slice(0, 180)}`,
          file_sha256: sha, mapping: {}, period_start: day, period_end: day, row_count: lines.length, net_sales: dbNum(net, 2) as number, created_by: null,
        }).select('id').single();
        if (error?.code === '23505') continue; // identical day saved by a parallel sync
        if (error || !imp) throw new Error(`could not save import (${error?.code})`);
        const rows = lines.map((l) => ({
          org_id: orgId, import_id: imp.id, location_id: link.location_id, sale_date: day, item_name: l.item, item_key: l.key,
          menu_item_id: byAlias.get(l.key) ?? byName.get(l.key) ?? null, quantity: dbNum(l.qty, 3) as number, net_sales: dbNum(l.net, 2) as number,
        }));
        for (let i = 0; i < rows.length; i += 500) {
          const { error: lineErr } = await db.from('sales_lines').insert(rows.slice(i, i + 500));
          if (lineErr) { await db.from('sales_imports').delete().eq('id', imp.id); throw new Error(`could not save lines (${lineErr.code})`); }
        }
        if (old.length) await db.from('sales_imports').delete().in('id', old.map((o) => o.id)).eq('org_id', orgId);
        // Gift card sales aren't food sales: mark them once (people can change it on the Sales page).
        const gift = lines.filter((l) => l.giftCard && !marked.has(l.key) && !byAlias.has(l.key)).map((l) => ({ org_id: orgId, item_key: l.key, category: 'not_sales' }));
        if (gift.length) { await db.from('sales_item_settings').upsert(gift, { onConflict: 'org_id,item_key', ignoreDuplicates: true }); gift.forEach((g) => marked.add(g.item_key)); }
        changedDays++;
      }
    }
    await db.from('pos_connections').update({ last_sync_at: new Date().toISOString(), synced_through: to, last_error: null, updated_at: new Date().toISOString() }).eq('id', conn.id);
    return await finish(conn.id, { ok: true, days: daysBetween(from, to).length, changedDays, skippedFileDays, through: to });
  } catch (e) {
    const reconnect = e instanceof SquareError && e.needsReconnect;
    console.error('square sync failed', e instanceof Error ? e.message : 'unknown');
    const error = reconnect ? 'Square access was removed or expired. Please reconnect Square.' : 'Square sync didn’t finish. MiseView will try again; your earlier sales are unchanged.';
    await db.from('pos_connections').update({ last_error: error, updated_at: new Date().toISOString(), ...(reconnect ? { status: 'needs_reconnect' } : {}) }).eq('id', conn.id);
    return await finish(conn.id, { ok: false, error });
  }
}

async function finish(connectionId: string, r: SyncResult): Promise<SyncResult> {
  await adminClient().from('pos_connections').update({ sync_started_at: null }).eq('id', connectionId);
  return r;
}

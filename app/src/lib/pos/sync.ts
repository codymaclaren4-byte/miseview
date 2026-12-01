import 'server-only';
// Pulls sales (and menu prices) from a connected POS into MiseView. Sales land in sales_imports/sales_lines
// (source 'square'), one import per location per day:
// - A day already uploaded from a file is skipped (the file wins; nothing is counted twice).
// - A day whose data hasn't changed is left alone, so frozen P&L weeks don't get false "newer data" warnings.
// - Work is done a week at a time within a time budget; a big first sync continues on the next run.
// - Runs with the service role: callers must have checked the user's role, or be a trusted job.
import { createHash } from 'node:crypto';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAllData } from '@/lib/supabase/paging';
import { dbNum } from '@/lib/supabase/numeric';
import { Decimal } from '@/core/decimal';
import { addDays } from '@/core/costing';
import { aggregateSquareOrders, dayCanonical, daysBetween, localDate, syncRange, utcWindow } from '@/core/pos';
import { compareMenu, squareCatalogToMenu } from '@/core/menu-import';
import { listCatalog, refreshToken, searchOrders, squareConfig, SquareError, type SquareConfig } from './square';

const outOfTime = (e: unknown) => e instanceof SquareError && e.code === 'BUDGET';
import { seal, unseal } from './seal';

export type SyncResult =
  | { ok: true; days: number; changedDays: number; skippedFileDays: number; through: string; partial: boolean; menuPrices: number; menuNew: number | null }
  | { ok: false; error: string };

const STALE_MS = 6 * 3600 * 1000;      // refresh sales when older than this
const RETRY_MS = 30 * 60 * 1000;       // after a failed attempt, wait this long before an automatic retry
const MENU_MS = 24 * 3600 * 1000;      // menu prices once a day
const CHUNK_DAYS = 7;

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

/** Should an automatic sync run now? (Not when one failed recently: back off instead of retrying on every page view.) */
export function isDue(c: { last_sync_at: string | null; last_attempt_at: string | null }, now = Date.now()): boolean {
  if (c.last_attempt_at && now - new Date(c.last_attempt_at).getTime() < RETRY_MS) return false;
  return !c.last_sync_at || now - new Date(c.last_sync_at).getTime() > STALE_MS;
}

export async function syncOrg(orgId: string, opts: { budgetMs?: number; forceMenu?: boolean } = {}): Promise<SyncResult> {
  const deadline = Date.now() + (opts.budgetMs ?? 20_000);
  const cfg = squareConfig();
  if (!cfg) return { ok: false, error: 'Square isn’t set up on this MiseView server yet.' };
  const db = adminClient();
  const { data: conn } = await db.from('pos_connections').select('id, status, synced_through, resync_from, menu_synced_at, auto_menu_prices').eq('org_id', orgId).eq('provider', 'square').maybeSingle();
  if (!conn) return { ok: false, error: 'Square isn’t connected.' };
  if (conn.status !== 'active') return { ok: false, error: 'Square needs to be reconnected.' };

  // One sync at a time per connection (a stuck claim expires after 10 minutes).
  const now = new Date().toISOString();
  const cutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { data: claimed } = await db.from('pos_connections').update({ sync_started_at: now, last_attempt_at: now })
    .eq('id', conn.id).or(`sync_started_at.is.null,sync_started_at.lt.${cutoff}`).select('id');
  if (!claimed?.length) return { ok: false, error: 'A sync is already running. Try again in a few minutes.' };

  try {
    const [{ data: org }, { data: allLinks }] = await Promise.all([
      db.from('organizations').select('timezone').eq('id', orgId).single(),
      db.from('pos_location_links').select('location_id, external_location_id, external_location_name, locations(active, timezone)').eq('connection_id', conn.id),
    ]);
    // Inactive locations don't receive new sales.
    const links = (allLinks ?? []).filter((l) => (l.locations as unknown as { active: boolean } | null)?.active !== false);
    if (!links.length) return await finish(conn.id, { ok: false, error: 'Choose which Square location feeds each MiseView location first.' }, true);
    const tz = org?.timezone ?? 'America/New_York';
    const today = localDate(new Date().toISOString(), tz)!;
    const range = syncRange(today, conn.synced_through);
    // A deleted file import asks for its days to be pulled again.
    const from = conn.resync_from && conn.resync_from < range.from ? (conn.resync_from < addDays(today, -365) ? addDays(today, -365) : conn.resync_from) : range.from;
    const to = range.to;
    const token = await accessToken(cfg, conn.id);

    // Matching, as for file imports: remembered POS names first, then exact menu names.
    const [{ data: aliases }, { data: menu }, { data: settings }] = await Promise.all([
      fetchAllData((a, b) => db.from('menu_item_aliases').select('alias_key, menu_item_id').eq('org_id', orgId).order('alias_key').range(a, b)),
      fetchAllData((a, b) => db.from('menu_items').select('id, name_key, price').eq('org_id', orgId).order('id').range(a, b)),
      fetchAllData((a, b) => db.from('sales_item_settings').select('item_key').eq('org_id', orgId).order('item_key').range(a, b)),
    ]);
    const byAlias = new Map((aliases ?? []).map((a) => [a.alias_key, a.menu_item_id]));
    const byName = new Map((menu ?? []).map((m) => [m.name_key, m.id]));
    const marked = new Set((settings ?? []).map((s) => s.item_key));

    let changedDays = 0, skippedFileDays = 0, doneThrough: string | null = null, partial = false;
    // A week at a time; within a week, location by location. Nothing new starts after the deadline, and a piece
    // that runs out of time is simply done again next run (each day is written all-or-nothing).
    let started = false;
    chunks: for (let cs = from; cs <= to; cs = addDays(cs, CHUNK_DAYS)) {
      const ce = addDays(cs, CHUNK_DAYS - 1) < to ? addDays(cs, CHUNK_DAYS - 1) : to;
      for (const link of links) {
        // The first piece always runs (so every run makes progress); later ones only with time left.
        if (started && Date.now() > deadline - 2_000) { partial = true; break chunks; }
        started = true;
        try {
          const ltz = (link.locations as unknown as { timezone: string | null } | null)?.timezone || tz;
          const r = await syncChunk({ orgId, link, tz: ltz, from: cs, to: ce, cfg, token, deadline, byAlias, byName, marked });
          changedDays += r.changed; skippedFileDays += r.skipped;
        } catch (e) {
          if (outOfTime(e)) { partial = true; break chunks; }
          throw e;
        }
      }
      doneThrough = ce;
      await db.from('pos_connections').update({ synced_through: ce, ...(conn.resync_from && ce >= to ? { resync_from: null } : {}), updated_at: new Date().toISOString() }).eq('id', conn.id);
    }
    if (!partial) await db.from('pos_connections').update({ last_sync_at: new Date().toISOString(), last_error: null, resync_from: null }).eq('id', conn.id);

    // Menu prices once a day (or when asked), only if there's time left.
    let menuPrices = 0, menuNew: number | null = null;
    const menuDue = opts.forceMenu || !conn.menu_synced_at || Date.now() - new Date(conn.menu_synced_at).getTime() > MENU_MS;
    // Menu step: only with time to spare, and its failure never undoes the sales sync.
    if (!partial && menuDue && Date.now() < deadline - 8_000) try {
      const rows = compareMenu(squareCatalogToMenu((await listCatalog(cfg, token, deadline)) as never[]), (menu ?? []).map((m) => ({ ...m, price: m.price as string | number | null })), aliases ?? []);
      menuNew = rows.filter((r) => r.status === 'new' || r.status === 'no_price').length;
      if (conn.auto_menu_prices) {
        for (const r of rows.filter((x) => x.status === 'price' && x.menuItemId && x.price !== null)) {
          const { error } = await db.from('menu_items').update({ price: r.price as unknown as number }).eq('id', r.menuItemId!).eq('org_id', orgId);
          if (!error) menuPrices++;
        }
      }
      await db.from('pos_connections').update({ menu_synced_at: new Date().toISOString(), menu_new_items: menuNew, menu_prices_updated: menuPrices }).eq('id', conn.id);
    } catch (e) {
      if (!outOfTime(e)) console.error('square menu sync failed', e instanceof Error ? e.message : 'unknown');
      menuNew = null;
    }

    await db.from('pos_connections').update({ last_error: null, updated_at: new Date().toISOString() }).eq('id', conn.id);
    return await finish(conn.id, { ok: true, days: daysBetween(from, doneThrough ?? from).length, changedDays, skippedFileDays, through: doneThrough ?? from, partial, menuPrices, menuNew }, true);
  } catch (e) {
    const reconnect = e instanceof SquareError && e.needsReconnect;
    console.error('square sync failed', e instanceof Error ? e.message : 'unknown');
    const error = reconnect ? 'Square access was removed or expired. Please reconnect Square.' : 'Square sync didn’t finish. MiseView will try again; your earlier sales are unchanged.';
    await db.from('pos_connections').update({ last_error: error, updated_at: new Date().toISOString(), ...(reconnect ? { status: 'needs_reconnect' } : {}) }).eq('id', conn.id);
    return await finish(conn.id, { ok: false, error }, false);
  }
}

type ChunkArgs = {
  orgId: string; link: { location_id: string; external_location_id: string; external_location_name: string | null }; tz: string; from: string; to: string;
  cfg: SquareConfig; token: string; deadline: number; byAlias: Map<string, string>; byName: Map<string, string>; marked: Set<string>;
};

async function syncChunk(a: ChunkArgs): Promise<{ changed: number; skipped: number }> {
  const db = adminClient();
  const { orgId, link, from, to } = a;
  const w = utcWindow(from, to);
  const orders = await searchOrders(a.cfg, a.token, link.external_location_id, w.start, w.end, a.deadline);
  const days = aggregateSquareOrders(orders, { timeZone: a.tz, from, to });

  let changed = 0, skipped = 0;
  for (const day of daysBetween(from, to)) {
    const lines = days.get(day) ?? [];
    const sha = createHash('sha256').update(`square|${link.location_id}|${day}|${dayCanonical(lines)}`).digest('hex');
    const net = lines.reduce((s, l) => s.plus(l.net), new Decimal(0));
    const rows = lines.map((l) => ({
      item_name: l.item, item_key: l.key, menu_item_id: a.byAlias.get(l.key) ?? a.byName.get(l.key) ?? null,
      quantity: l.qty.toDecimalPlaces(3).toFixed(3), net_sales: l.net.toDecimalPlaces(2).toFixed(2),
    }));
    // One transaction per day, under a per-location lock shared with file imports: complete or not at all,
    // and a day covered by an uploaded file is never written.
    const { data: outcome, error } = await db.rpc('replace_pos_day', {
      p_org: orgId, p_location: link.location_id, p_day: day, p_source: 'square', p_sha: sha,
      p_file_name: `Square · ${(link.external_location_name ?? 'location').slice(0, 180)}`, p_net: dbNum(net, 2) as number, p_rows: rows,
    });
    if (error) throw new Error(`save day (${error.code})`);
    if (outcome === 'file') { if (lines.length) skipped++; continue; }
    if (outcome === 'changed' || outcome === 'cleared') changed++;
    // Gift card sales aren't food sales: mark them once (people can change it on the Sales page).
    const gift = lines.filter((l) => l.giftCard && !a.marked.has(l.key) && !a.byAlias.has(l.key)).map((l) => ({ org_id: orgId, item_key: l.key, category: 'not_sales' }));
    if (gift.length) { await db.from('sales_item_settings').upsert(gift, { onConflict: 'org_id,item_key', ignoreDuplicates: true }); gift.forEach((g) => a.marked.add(g.item_key)); }
  }
  return { changed, skipped };
}

/** Releases the one-at-a-time claim. A finished sync also clears the failure back-off. */
async function finish(connectionId: string, r: SyncResult, clearAttempt: boolean): Promise<SyncResult> {
  await adminClient().from('pos_connections').update({ sync_started_at: null, ...(clearAttempt ? { last_attempt_at: null } : {}) }).eq('id', connectionId);
  return r;
}

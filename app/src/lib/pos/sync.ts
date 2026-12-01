import 'server-only';
// Pulls sales and menus from connected POS systems (Square, Toast) into MiseView. Sales land in
// sales_imports/sales_lines (source = provider), one import per location per day:
// - Each day is written in one transaction (replace_pos_day) under a per-location lock shared with file imports:
//   a day uploaded from a file always wins; nothing is half-written or counted twice.
// - A day whose data hasn't changed is left alone, so frozen P&L weeks don't get false "newer data" warnings.
// - Work is done a week at a time within a time budget; a big first sync continues on the next run.
// - Menu: items new in the POS are added automatically (flagged incomplete until their parts are added);
//   prices of matched items follow the POS when that's switched on and the price is unambiguous.
// - Runs with the service role: callers must have checked the user's role, or be a trusted job.
import { createHash } from 'node:crypto';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAllData } from '@/lib/supabase/paging';
import { dbNum } from '@/lib/supabase/numeric';
import { Decimal } from '@/core/decimal';
import { addDays } from '@/core/costing';
import { aggregateSquareOrders, dayCanonical, daysBetween, localDate, syncRange, utcWindow, type DayLine } from '@/core/pos';
import { compareMenu, squareCatalogToMenu, type PosMenuItem } from '@/core/menu-import';
import { aggregateToastOrders, inferToastPriceMode, toastDate, toastMenuToItems, type PriceMode, type TOrder } from '@/core/toast';
import { listCatalog, refreshToken, searchOrders, squareConfig, SquareError, type SquareConfig } from './square';
import { toastLogin, toastMenus, toastOrdersForDay, ToastError, type ToastCreds } from './toast';
import { seal, unseal } from './seal';
import { reportError } from '@/lib/errors/report';

export type Provider = 'square' | 'toast';
export const PROVIDER_LABEL: Record<Provider, string> = { square: 'Square', toast: 'Toast' };

export type SyncResult =
  | { ok: true; days: number; changedDays: number; skippedFileDays: number; through: string; partial: boolean; menuPrices: number; menuAdded: number | null }
  | { ok: false; error: string };

const STALE_MS = 6 * 3600 * 1000;      // refresh sales when older than this
const RETRY_MS = 30 * 60 * 1000;       // after a failed attempt, wait this long before an automatic retry
const MENU_MS = 24 * 3600 * 1000;      // menu once a day
const CHUNK_DAYS: Record<Provider, number> = { square: 7, toast: 1 }; // Toast: one business day per piece (busy days are big)
const RECHECK_DAYS: Record<Provider, number> = { square: 3, toast: 14 };

const outOfTime = (e: unknown) => (e instanceof SquareError || e instanceof ToastError) && e.code === 'BUDGET';
const needsReconnect = (e: unknown) => (e instanceof SquareError || e instanceof ToastError) && e.needsReconnect;
class Unverified extends Error {}

/** Valid Square access token for a connection, refreshed when it expires within 3 days. */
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

/** Toast: the stored credentials and a cached bearer token (signed in again when it's about to expire). */
export async function toastSession(connectionId: string, deadline?: number): Promise<{ creds: ToastCreds; token: string }> {
  const db = adminClient();
  const { data: tok } = await db.from('pos_tokens').select('access_token_enc, refresh_token_enc, expires_at').eq('connection_id', connectionId).single();
  if (!tok) throw new ToastError('No credentials stored.', 401);
  const creds = JSON.parse(unseal(tok.access_token_enc)) as ToastCreds;
  const cached = tok.refresh_token_enc ? unseal(tok.refresh_token_enc) : '';
  if (cached && tok.expires_at && new Date(tok.expires_at).getTime() > Date.now() + 5 * 60 * 1000) return { creds, token: cached };
  const s = await toastLogin(creds, deadline);
  await db.from('pos_tokens').update({ refresh_token_enc: seal(s.token), expires_at: s.expiresAt, updated_at: new Date().toISOString() }).eq('connection_id', connectionId);
  return { creds, token: s.token };
}

/** Should an automatic sync run now? (Not when one failed recently: back off instead of retrying on every page view.) */
export function isDue(c: { last_sync_at: string | null; last_attempt_at: string | null }, now = Date.now()): boolean {
  if (c.last_attempt_at && now - new Date(c.last_attempt_at).getTime() < RETRY_MS) return false;
  return !c.last_sync_at || now - new Date(c.last_sync_at).getTime() > STALE_MS;
}

type Link = { location_id: string; external_location_id: string; external_location_name: string | null; tz: string };
type Adapter = {
  daySales(link: Link, from: string, to: string, deadline: number): Promise<Map<string, DayLine[]>>;
  menu(links: Link[], deadline: number): Promise<PosMenuItem[]>;
};
type Conn = { id: string; provider: string; price_mode: string | null };

async function adapterFor(conn: Conn, deadline: number): Promise<Adapter> {
  if (conn.provider === 'square') {
    const cfg = squareConfig();
    if (!cfg) throw new Unverified('Square isn’t set up on this MiseView server yet.');
    const token = await accessToken(cfg, conn.id);
    return {
      async daySales(link, from, to, dl) {
        const w = utcWindow(from, to);
        return aggregateSquareOrders(await searchOrders(cfg, token, link.external_location_id, w.start, w.end, dl), { timeZone: link.tz, from, to });
      },
      async menu() { return squareCatalogToMenu((await listCatalog(cfg, token, deadline)) as never[]); },
    };
  }
  const { creds, token } = await toastSession(conn.id, deadline);
  let mode = conn.price_mode as PriceMode | null;
  return {
    async daySales(link, from, to, dl) {
      const orders: TOrder[] = [];
      for (const d of daysBetween(from, to)) orders.push(...await toastOrdersForDay(creds.host, token, link.external_location_id, toastDate(d), dl));
      // How to read Toast's selection price is chosen from the data (it must add up to each check's own total).
      const check = inferToastPriceMode(orders);
      if (check.status === 'ok' && check.mode !== mode) { mode = check.mode; await adminClient().from('pos_connections').update({ price_mode: mode }).eq('id', conn.id); }
      // Doesn't add up: refuse, unless it's a very quiet day and the reading was already proven on busier days.
      if (check.status === 'mismatch' && !(check.usable < 5 && mode)) {
        throw new Unverified(`Toast’s sales for ${from} don’t add up to the check totals, so MiseView didn’t import them (and stopped there so nothing is wrong). Please upload a sales export for these days on the Sales page, and tell support@miseview.com.`);
      }
      return aggregateToastOrders(orders, check.status === 'ok' ? check.mode : (mode ?? 'line'), { from, to });
    },
    async menu(links) {
      const merged = new Map<string, PosMenuItem>();
      for (const l of links) {
        for (const it of toastMenuToItems(await toastMenus(creds.host, token, l.external_location_id, deadline))) {
          const prev = merged.get(it.key);
          if (!prev) merged.set(it.key, it); else if (prev.price !== it.price) prev.priceVaries = true;
        }
      }
      return [...merged.values()];
    },
  };
}

/** Syncs every active POS connection of a restaurant. */
/** A Square connection can only sync when Square is set up on this server. */
export const canSync = (c: { provider: string; status: string }) => c.status === 'active' && (c.provider !== 'square' || !!squareConfig());

/** Syncs every active POS connection of a restaurant (one failing doesn't stop the others). */
export async function syncOrg(orgId: string, opts: { budgetMs?: number; forceMenu?: boolean } = {}): Promise<SyncResult> {
  const { data: all } = await adminClient().from('pos_connections').select('id, provider, status').eq('org_id', orgId).order('provider');
  const conns = (all ?? []).filter(canSync);
  if (!conns.length) return { ok: false, error: 'No POS is connected and ready to sync.' };
  const deadline = Date.now() + (opts.budgetMs ?? 20_000);
  const results: { name: string; r: SyncResult }[] = [];
  for (const [i, c] of conns.entries()) {
    const share = Math.max(3_000, (deadline - Date.now()) / (conns.length - i));
    results.push({ name: PROVIDER_LABEL[c.provider as Provider], r: await syncConnection(c.id, { budgetMs: share, forceMenu: opts.forceMenu }) });
  }
  const failed = results.filter((x) => !x.r.ok);
  if (failed.length === results.length) return failed.length > 1 ? { ok: false, error: failed.map((x) => `${x.name}: ${(x.r as { error: string }).error}`).join(' ') } : failed[0].r;
  const oks = results.filter((x) => x.r.ok).map((x) => x.r as Extract<SyncResult, { ok: true }>);
  const sum = (k: 'days' | 'changedDays' | 'skippedFileDays' | 'menuPrices') => oks.reduce((t, r) => t + r[k], 0);
  return {
    ok: true, days: sum('days'), changedDays: sum('changedDays'), skippedFileDays: sum('skippedFileDays'), menuPrices: sum('menuPrices'),
    through: oks.map((r) => r.through).sort()[0], partial: oks.some((r) => r.partial),
    menuAdded: oks.some((r) => r.menuAdded !== null) ? oks.reduce((t, r) => t + (r.menuAdded ?? 0), 0) : null,
  };
}

export async function syncConnection(connectionId: string, opts: { budgetMs?: number; forceMenu?: boolean } = {}): Promise<SyncResult> {
  const deadline = Date.now() + (opts.budgetMs ?? 20_000);
  const db = adminClient();
  const { data: conn } = await db.from('pos_connections').select('id, org_id, provider, status, synced_through, resync_from, menu_synced_at, auto_menu_prices, price_mode').eq('id', connectionId).maybeSingle();
  if (!conn) return { ok: false, error: 'Not connected.' };
  const label = PROVIDER_LABEL[conn.provider as Provider] ?? 'POS';
  const orgId = conn.org_id;
  if (conn.status !== 'active') return { ok: false, error: `${label} needs to be reconnected.` };
  if (!canSync(conn)) return { ok: false, error: `${label} isn’t set up on this MiseView server yet.` };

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
    const tz = org?.timezone ?? 'America/New_York';
    // Inactive locations don't receive new sales. Each location's own time zone sets its day boundaries.
    const links: Link[] = (allLinks ?? [])
      .filter((l) => (l.locations as unknown as { active: boolean } | null)?.active !== false)
      .map((l) => ({ ...l, tz: (l.locations as unknown as { timezone: string | null } | null)?.timezone || tz }));
    if (!links.length) return await finish(conn.id, { ok: false, error: `Choose which ${label} location feeds each MiseView location first.` }, true);
    const today = localDate(new Date().toISOString(), tz)!;
    const provider = conn.provider as Provider;
    const range = syncRange(today, conn.synced_through, 56, RECHECK_DAYS[provider]);
    // A deleted file import asks for its days to be pulled again.
    const from = conn.resync_from && conn.resync_from < range.from ? (conn.resync_from < addDays(today, -365) ? addDays(today, -365) : conn.resync_from) : range.from;
    const to = range.to;
    const adapter = await adapterFor(conn, deadline);

    // Matching, as for file imports: remembered POS names first, then exact menu names.
    const [{ data: aliases }, { data: menu }, { data: settings }] = await Promise.all([
      fetchAllData((a, b) => db.from('menu_item_aliases').select('alias_key, menu_item_id').eq('org_id', orgId).order('alias_key').range(a, b)),
      fetchAllData((a, b) => db.from('menu_items').select('id, name_key, price').eq('org_id', orgId).order('id').range(a, b)),
      fetchAllData((a, b) => db.from('sales_item_settings').select('item_key').eq('org_id', orgId).order('item_key').range(a, b)),
    ]);
    const byAlias = new Map((aliases ?? []).map((a) => [a.alias_key, a.menu_item_id]));
    const byName = new Map((menu ?? []).map((m) => [m.name_key, m.id]));
    const marked = new Set((settings ?? []).map((s) => s.item_key));

    let changedDays = 0, skippedFileDays = 0, doneThrough: string | null = null, partial = false, started = false;
    // A week at a time; within a week, location by location. The first piece always runs (so every run makes
    // progress); later ones only with time left. A piece that runs out of time is done again next run.
    const step = CHUNK_DAYS[provider];
    let resync = conn.resync_from;
    let firstPiece = true;
    chunks: for (let cs = from; cs <= to; cs = addDays(cs, step)) {
      const ce = addDays(cs, step - 1) < to ? addDays(cs, step - 1) : to;
      for (const link of links) {
        if (started && Date.now() > deadline - 2_000) { partial = true; break chunks; }
        started = true;
        try {
          // The first piece gets at least 6 s even if setup ate the budget, so every run makes progress.
          const days = await adapter.daySales(link, cs, ce, firstPiece ? Math.max(deadline, Date.now() + 6_000) : deadline);
          firstPiece = false;
          const r = await writeDays({ orgId, provider: conn.provider as Provider, label, link, from: cs, to: ce, days, byAlias, byName, marked });
          changedDays += r.changed; skippedFileDays += r.skipped;
        } catch (e) {
          if (outOfTime(e)) { partial = true; break chunks; }
          throw e;
        }
      }
      doneThrough = ce;
      // Progress is kept: a re-pull of old days moves forward (never restarts), and "synced through" never goes back.
      if (resync) resync = addDays(ce, 1) < range.from ? addDays(ce, 1) : null;
      await db.from('pos_connections').update({
        ...(!conn.synced_through || ce > conn.synced_through ? { synced_through: ce } : {}),
        resync_from: resync, updated_at: new Date().toISOString(),
      }).eq('id', conn.id);
    }
    if (!partial) await db.from('pos_connections').update({ last_sync_at: new Date().toISOString(), last_error: null }).eq('id', conn.id);

    // Menu once a day (or when asked), only with time to spare; its failure never undoes the sales sync.
    let menuPrices = 0, menuAdded: number | null = null;
    const menuDue = opts.forceMenu || !conn.menu_synced_at || Date.now() - new Date(conn.menu_synced_at).getTime() > MENU_MS;
    if (!partial && menuDue && Date.now() < deadline - 8_000) {
      try {
        const r = await syncMenu({ orgId, provider: conn.provider as Provider, items: await adapter.menu(links, deadline), menu: menu ?? [], aliases: aliases ?? [], autoPrices: conn.auto_menu_prices });
        menuPrices = r.prices; menuAdded = r.added;
        await db.from('pos_connections').update({ menu_synced_at: new Date().toISOString(), menu_new_items: r.added, menu_prices_updated: r.prices }).eq('id', conn.id);
      } catch (e) {
        if (!outOfTime(e)) console.error(`${conn.provider} menu sync failed`, e instanceof Error ? e.message : 'unknown');
      }
    }

    await db.from('pos_connections').update({ last_error: null, updated_at: new Date().toISOString() }).eq('id', conn.id);
    return await finish(conn.id, { ok: true, days: daysBetween(from, doneThrough ?? from).length, changedDays, skippedFileDays, through: doneThrough ?? from, partial, menuPrices, menuAdded }, true);
  } catch (e) {
    const reconnect = needsReconnect(e);
    console.error(`${conn.provider} sync failed`, e instanceof Error ? e.message : 'unknown');
    if (!needsReconnect(e) && !(e instanceof Unverified)) await reportError('pos-sync', conn.provider, e);
    const error = e instanceof Unverified ? e.message
      : reconnect ? (conn.provider === 'toast' ? 'Toast didn’t accept the access key (it may have been rotated or deleted). Please enter it again.' : 'Square access was removed or expired. Please reconnect Square.')
      : `${label} sync didn’t finish. MiseView will try again; your earlier sales are unchanged.`;
    await db.from('pos_connections').update({ last_error: error.slice(0, 500), updated_at: new Date().toISOString(), ...(reconnect ? { status: 'needs_reconnect' } : {}) }).eq('id', conn.id);
    return await finish(conn.id, { ok: false, error }, false);
  }
}

type WriteArgs = {
  orgId: string; provider: Provider; label: string; link: Link; from: string; to: string; days: Map<string, DayLine[]>;
  byAlias: Map<string, string>; byName: Map<string, string>; marked: Set<string>;
};

async function writeDays(a: WriteArgs): Promise<{ changed: number; skipped: number }> {
  const db = adminClient();
  const { orgId, link } = a;
  let changed = 0, skipped = 0;
  for (const day of daysBetween(a.from, a.to)) {
    const lines = a.days.get(day) ?? [];
    const sha = createHash('sha256').update(`${a.provider}|${link.location_id}|${day}|${dayCanonical(lines)}`).digest('hex');
    const net = lines.reduce((s, l) => s.plus(l.net), new Decimal(0));
    const rows = lines.map((l) => ({
      item_name: l.item, item_key: l.key, menu_item_id: a.byAlias.get(l.key) ?? a.byName.get(l.key) ?? null,
      quantity: l.qty.toDecimalPlaces(3).toFixed(3), net_sales: l.net.toDecimalPlaces(2).toFixed(2),
    }));
    // One transaction per day, under a per-location lock shared with file imports: complete or not at all,
    // and a day covered by an uploaded file is never written.
    const { data: outcome, error } = await db.rpc('replace_pos_day', {
      p_org: orgId, p_location: link.location_id, p_day: day, p_source: a.provider, p_sha: sha,
      p_file_name: `${a.label} · ${(link.external_location_name ?? 'location').slice(0, 180)}`, p_net: dbNum(net, 2) as number, p_rows: rows,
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

/**
 * Menu from the POS: new items are added (marked as coming from the POS; they're incomplete until their parts and,
 * if needed, a price are entered), past sales under those names are matched, and unambiguous price changes follow
 * the POS when that's switched on.
 */
export async function syncMenu(a: {
  orgId: string; provider: Provider; items: PosMenuItem[]; menu: { id: string; name_key: string; price: unknown }[];
  aliases: { alias_key: string; menu_item_id: string }[]; autoPrices: boolean;
}): Promise<{ added: number; prices: number }> {
  const db = adminClient();
  const rows = compareMenu(a.items, a.menu.map((m) => ({ ...m, price: m.price as string | number | null })), a.aliases);
  const now = new Date().toISOString();
  // Only items this POS has never shown before are added: one someone deleted doesn't come back tomorrow.
  const [{ data: seenRows }, { data: settings }] = await Promise.all([
    fetchAllData((x, y) => db.from('pos_menu_seen').select('item_key').eq('org_id', a.orgId).eq('provider', a.provider).order('item_key').range(x, y)),
    fetchAllData((x, y) => db.from('sales_item_settings').select('item_key, category').eq('org_id', a.orgId).order('item_key').range(x, y)),
  ]);
  const seenBefore = new Set((seenRows ?? []).map((r) => r.item_key));
  // Items marked on the Sales page keep their mark: "not food sales" (gift cards, merchandise) is never added; bar stays bar.
  const mark = new Map((settings ?? []).map((r) => [r.item_key, r.category]));
  const dup = new Set<string>();
  const fresh = rows.filter((r) => (r.status === 'new' || r.status === 'no_price') && r.key.length <= 160 && !seenBefore.has(r.key) && mark.get(r.key) !== 'not_sales' && !dup.has(r.key) && dup.add(r.key))
    .map((r) => ({ org_id: a.orgId, name: r.name, name_key: r.key, price: r.price as unknown as number | null, category: r.category, sales_category: r.alcohol || mark.get(r.key) === 'alcohol' ? 'alcohol' : 'food', active: true, source: a.provider, auto_added_at: now }));
  let added = 0;
  for (let i = 0; i < fresh.length; i += 500) {
    const { data, error } = await db.from('menu_items').upsert(fresh.slice(i, i + 500), { onConflict: 'org_id,name_key', ignoreDuplicates: true }).select('id');
    if (error) throw new Error(`add menu items (${error.code})`);
    added += data?.length ?? 0;
  }
  if (added) await db.rpc('match_sales_to_menu', { p_org: a.orgId });
  const newKeys = [...new Set(rows.map((r) => r.key))].filter((k) => !seenBefore.has(k)).map((k) => ({ org_id: a.orgId, provider: a.provider, item_key: k }));
  for (let i = 0; i < newKeys.length; i += 500) await db.from('pos_menu_seen').upsert(newKeys.slice(i, i + 500), { onConflict: 'org_id,provider,item_key', ignoreDuplicates: true });
  let prices = 0;
  if (a.autoPrices) {
    for (const r of rows.filter((x) => x.status === 'price' && x.menuItemId && x.price !== null)) {
      const { error } = await db.from('menu_items').update({ price: r.price as unknown as number }).eq('id', r.menuItemId!).eq('org_id', a.orgId);
      if (!error) prices++;
    }
  }
  return { added, prices };
}

/** Releases the one-at-a-time claim. A finished sync also clears the failure back-off. */
async function finish(connectionId: string, r: SyncResult, clearAttempt: boolean): Promise<SyncResult> {
  await adminClient().from('pos_connections').update({ sync_started_at: null, ...(clearAttempt ? { last_attempt_at: null } : {}) }).eq('id', connectionId);
  return r;
}

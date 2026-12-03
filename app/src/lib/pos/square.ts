import 'server-only';
// Square API client (OAuth code flow + Orders/Locations). Server only: uses the application secret.
// Docs: developer.squareup.com/docs/oauth-api/overview, /reference/square/orders-api/search-orders
import type { SqOrder } from '@/core/pos';

const VERSION = '2026-11-18';
export const SQUARE_STATE_COOKIE = 'mv_sq_oauth';
export const SQUARE_SCOPES = ['MERCHANT_PROFILE_READ', 'ORDERS_READ', 'ITEMS_READ'];

let warnedEnv = false;
/** Square settings, or null when Square isn't set up. SQUARE_ENVIRONMENT must say exactly "sandbox" or "production":
 *  a missing or mistyped value turns Square off (with a log line) instead of quietly using the test environment. */
export function squareConfig() {
  const appId = process.env.SQUARE_APPLICATION_ID;
  const secret = process.env.SQUARE_APPLICATION_SECRET;
  const rawEnv = process.env.SQUARE_ENVIRONMENT;
  const keyOk = Buffer.from(process.env.POS_TOKEN_KEY ?? '', 'base64').length === 32;
  if (!appId || !secret || !keyOk) return null;
  if (rawEnv !== 'production' && rawEnv !== 'sandbox') {
    if (!warnedEnv) { warnedEnv = true; console.error('Square: SQUARE_ENVIRONMENT must be "sandbox" or "production"; Square is off until it is.'); }
    return null;
  }
  const env = rawEnv;
  return { appId, secret, env, host: env === 'production' ? 'https://connect.squareup.com' : 'https://connect.squareupsandbox.com' } as const;
}
export type SquareConfig = NonNullable<ReturnType<typeof squareConfig>>;

export class SquareError extends Error {
  retryAfterMs?: number;
  constructor(message: string, public status: number, public code?: string) { super(message); }
  get needsReconnect() { return this.status === 401 || this.code === 'UNAUTHORIZED' || this.code === 'ACCESS_TOKEN_REVOKED' || this.code === 'ACCESS_TOKEN_EXPIRED' || this.code === 'INVALID_GRANT'; }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** deadline: epoch ms by which the call must finish (sync time budget). Past it, nothing new starts. */
type Init = { method?: string; token?: string; body?: unknown; auth?: string; deadline?: number };
export const outOfTime = () => new SquareError('Out of time for this run.', 408, 'BUDGET');

/** One Square request. Busy (429) or server errors (5xx) and network failures are retried up to 2 times with back-off. */
async function call<T>(cfg: SquareConfig, path: string, init: Init = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await callOnce<T>(cfg, path, init);
    } catch (e) {
      const retryable = !(e instanceof SquareError) || e.status === 429 || e.status >= 500;
      if (!retryable || attempt >= 2 || (e instanceof SquareError && e.code === 'BUDGET')) throw e;
      const wait = e instanceof SquareError && e.retryAfterMs ? Math.min(e.retryAfterMs, 10_000) : 500 * 2 ** attempt;
      if (init.deadline && Date.now() + wait + 2_000 > init.deadline) throw outOfTime();
      await sleep(wait);
    }
  }
}

async function callOnce<T>(cfg: SquareConfig, path: string, init: Init): Promise<T> {
  const left = init.deadline ? init.deadline - Date.now() : 15_000;
  if (left < 1_500) throw outOfTime();
  const ctrl = AbortSignal.timeout(Math.min(15_000, left));
  const res = await fetch(`${cfg.host}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'Square-Version': VERSION,
      'Content-Type': 'application/json',
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : init.auth ? { Authorization: init.auth } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: ctrl,
    cache: 'no-store',
  });
  const json = (await res.json().catch(() => ({}))) as { errors?: { code?: string; detail?: string }[]; type?: string; message?: string };
  if (!res.ok) {
    const code = json.errors?.[0]?.code ?? json.type;
    // Never include tokens; Square error details are safe to log.
    const err = new SquareError(`Square ${path} failed (${res.status} ${code ?? ''})`, res.status, code?.toUpperCase());
    const ra = Number(res.headers.get('retry-after'));
    if (Number.isFinite(ra) && ra > 0) err.retryAfterMs = ra * 1000;
    throw err;
  }
  return json as T;
}

export function authorizeUrl(cfg: SquareConfig, state: string): string {
  const u = new URL(`${cfg.host}/oauth2/authorize`);
  u.searchParams.set('client_id', cfg.appId);
  u.searchParams.set('scope', SQUARE_SCOPES.join(' '));
  u.searchParams.set('state', state);
  if (cfg.env === 'production') u.searchParams.set('session', 'false'); // always show the Square sign-in (not supported in sandbox)
  return u.toString();
}

type TokenResponse = { access_token: string; refresh_token: string; expires_at?: string; merchant_id: string };

export const exchangeCode = (cfg: SquareConfig, code: string) =>
  call<TokenResponse>(cfg, '/oauth2/token', { method: 'POST', body: { client_id: cfg.appId, client_secret: cfg.secret, code, grant_type: 'authorization_code' } });

export const refreshToken = (cfg: SquareConfig, refresh: string) =>
  call<TokenResponse>(cfg, '/oauth2/token', { method: 'POST', body: { client_id: cfg.appId, client_secret: cfg.secret, refresh_token: refresh, grant_type: 'refresh_token' } });

/** Revokes this connection's token. onlyThisToken: another MiseView restaurant uses the same Square account, so keep its access. */
export const revokeToken = (cfg: SquareConfig, accessToken: string, onlyThisToken: boolean) =>
  call<{ success?: boolean }>(cfg, '/oauth2/revoke', { method: 'POST', auth: `Client ${cfg.secret}`, body: { client_id: cfg.appId, access_token: accessToken, revoke_only_access_token: onlyThisToken } });

export type SqLocation = { id: string; name?: string; status?: string; timezone?: string; business_name?: string };
export async function listLocations(cfg: SquareConfig, token: string): Promise<SqLocation[]> {
  return (await call<{ locations?: SqLocation[] }>(cfg, '/v2/locations', { token })).locations ?? [];
}

/** Every COMPLETED order closed in the window at one location (all pages; capped so a runaway can't loop forever). */
export async function searchOrders(cfg: SquareConfig, token: string, locationId: string, startAt: string, endAt: string, deadline?: number): Promise<SqOrder[]> {
  const query = {
    filter: { state_filter: { states: ['COMPLETED'] }, date_time_filter: { closed_at: { start_at: startAt, end_at: endAt } } },
    sort: { sort_field: 'CLOSED_AT', sort_order: 'ASC' },
  };
  const out: SqOrder[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 400; page++) {
    const r = await call<{ orders?: SqOrder[]; cursor?: string }>(cfg, '/v2/orders/search', {
      method: 'POST', token, deadline, body: { location_ids: [locationId], query, limit: 500, ...(cursor ? { cursor } : {}) },
    });
    out.push(...(r.orders ?? []));
    if (!r.cursor) return out;
    cursor = r.cursor;
  }
  throw new SquareError('Too many orders to sync at once.', 413, 'TOO_MANY');
}

/** The whole item library: items, their variations and categories (100 per page; capped). */
export async function listCatalog(cfg: SquareConfig, token: string, deadline?: number): Promise<unknown[]> {
  const out: unknown[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 300; page++) {
    const q = new URLSearchParams({ types: 'ITEM,ITEM_VARIATION,CATEGORY', ...(cursor ? { cursor } : {}) });
    const r = await call<{ objects?: unknown[]; cursor?: string }>(cfg, `/v2/catalog/list?${q}`, { token, deadline });
    out.push(...(r.objects ?? []));
    if (!r.cursor) return out;
    cursor = r.cursor;
  }
  throw new SquareError('Item library too large to read at once.', 413, 'TOO_MANY');
}

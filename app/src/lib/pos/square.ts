import 'server-only';
// Square API client (OAuth code flow + Orders/Locations). Server only: uses the application secret.
// Docs: developer.squareup.com/docs/oauth-api/overview, /reference/square/orders-api/search-orders
import type { SqOrder } from '@/core/pos';

const VERSION = '2026-11-18';
export const SQUARE_STATE_COOKIE = 'mv_sq_oauth';
export const SQUARE_SCOPES = ['MERCHANT_PROFILE_READ', 'ORDERS_READ', 'ITEMS_READ'];

export function squareConfig() {
  const appId = process.env.SQUARE_APPLICATION_ID;
  const secret = process.env.SQUARE_APPLICATION_SECRET;
  const env = process.env.SQUARE_ENVIRONMENT === 'production' ? 'production' : 'sandbox';
  const keyOk = Buffer.from(process.env.POS_TOKEN_KEY ?? '', 'base64').length === 32;
  if (!appId || !secret || !keyOk) return null;
  return { appId, secret, env, host: env === 'production' ? 'https://connect.squareup.com' : 'https://connect.squareupsandbox.com' } as const;
}
export type SquareConfig = NonNullable<ReturnType<typeof squareConfig>>;

export class SquareError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
  get needsReconnect() { return this.status === 401 || this.code === 'UNAUTHORIZED' || this.code === 'ACCESS_TOKEN_REVOKED' || this.code === 'ACCESS_TOKEN_EXPIRED' || this.code === 'INVALID_GRANT'; }
}

async function call<T>(cfg: SquareConfig, path: string, init: { method?: string; token?: string; body?: unknown; auth?: string } = {}): Promise<T> {
  const ctrl = AbortSignal.timeout(30_000);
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
    throw new SquareError(`Square ${path} failed (${res.status} ${code ?? ''})`, res.status, code?.toUpperCase());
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

export const revokeMerchant = (cfg: SquareConfig, merchantId: string) =>
  call<{ success?: boolean }>(cfg, '/oauth2/revoke', { method: 'POST', auth: `Client ${cfg.secret}`, body: { client_id: cfg.appId, merchant_id: merchantId } });

export type SqLocation = { id: string; name?: string; status?: string; timezone?: string; business_name?: string };
export async function listLocations(cfg: SquareConfig, token: string): Promise<SqLocation[]> {
  return (await call<{ locations?: SqLocation[] }>(cfg, '/v2/locations', { token })).locations ?? [];
}

/** Every COMPLETED order closed in the window at one location (all pages; capped so a runaway can't loop forever). */
export async function searchOrders(cfg: SquareConfig, token: string, locationId: string, startAt: string, endAt: string): Promise<SqOrder[]> {
  const query = {
    filter: { state_filter: { states: ['COMPLETED'] }, date_time_filter: { closed_at: { start_at: startAt, end_at: endAt } } },
    sort: { sort_field: 'CLOSED_AT', sort_order: 'ASC' },
  };
  const out: SqOrder[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 400; page++) {
    const r = await call<{ orders?: SqOrder[]; cursor?: string }>(cfg, '/v2/orders/search', {
      method: 'POST', token, body: { location_ids: [locationId], query, limit: 500, ...(cursor ? { cursor } : {}) },
    });
    out.push(...(r.orders ?? []));
    if (!r.cursor) return out;
    cursor = r.cursor;
  }
  throw new SquareError('Too many orders to sync at once.', 413, 'TOO_MANY');
}

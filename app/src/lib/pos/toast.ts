import 'server-only';
// Toast "Standard API access" client (read-only credentials the restaurant creates in Toast Web).
// Docs: doc.toasttab.com/doc/devguide/authentication.html, /openapi/orders/operation/ordersBulkGet/, /openapi/menus/operation/menusGet/
import { toastHost, type TMenus, type TOrder } from '@/core/toast';

export type ToastCreds = { host: string; clientId: string; clientSecret: string };

export class ToastError extends Error {
  retryAfterMs?: number;
  constructor(message: string, public status: number, public code?: string) { super(message); }
  /** 401 = the credentials stopped working (secret rotated / deleted). */
  get needsReconnect() { return this.status === 401; }
}
const outOfTime = () => new ToastError('Out of time for this run.', 408, 'BUDGET');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function callOnce<T>(url: string, init: RequestInit, deadline?: number): Promise<T> {
  const left = deadline ? deadline - Date.now() : 15_000;
  if (left < 1_500) throw outOfTime();
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(Math.min(15_000, left)), cache: 'no-store' });
  if (!res.ok) {
    const err = new ToastError(`Toast ${new URL(url).pathname} failed (${res.status})`, res.status);
    const ra = Number(res.headers.get('retry-after'));
    if (Number.isFinite(ra) && ra > 0) err.retryAfterMs = ra * 1000;
    throw err;
  }
  return (await res.json()) as T;
}

/** Retries busy (429), server errors and network failures twice, never past the deadline. */
async function call<T>(url: string, init: RequestInit, deadline?: number): Promise<T> {
  if (toastHost(new URL(url).origin) !== new URL(url).origin) throw new ToastError('Not a Toast address.', 400, 'HOST');
  for (let attempt = 0; ; attempt++) {
    try { return await callOnce<T>(url, init, deadline); } catch (e) {
      const retryable = !(e instanceof ToastError) || e.status === 429 || e.status >= 500;
      if (!retryable || attempt >= 2 || (e instanceof ToastError && e.code === 'BUDGET')) throw e;
      const wait = e instanceof ToastError && e.retryAfterMs ? Math.min(e.retryAfterMs, 10_000) : 500 * 2 ** attempt;
      if (deadline && Date.now() + wait + 2_000 > deadline) throw outOfTime();
      await sleep(wait);
    }
  }
}

/** Bearer token (valid about a day). */
export async function toastLogin(c: ToastCreds, deadline?: number): Promise<{ token: string; expiresAt: string }> {
  const r = await call<{ token?: { accessToken?: string; expiresIn?: number } }>(`${c.host}/authentication/v1/authentication/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: c.clientId, clientSecret: c.clientSecret, userAccessType: 'TOAST_MACHINE_CLIENT' }),
  }, deadline);
  const token = r.token?.accessToken;
  if (!token) throw new ToastError('Toast sign-in returned no token.', 401);
  const secs = typeof r.token?.expiresIn === 'number' && r.token.expiresIn > 0 ? r.token.expiresIn : 3600;
  return { token, expiresAt: new Date(Date.now() + (secs - 120) * 1000).toISOString() };
}

const headers = (token: string, guid: string) => ({ Authorization: `Bearer ${token}`, 'Toast-Restaurant-External-ID': guid });

/** All orders for one business day (yyyymmdd) at one location; pages of 100 (Toast's max), 5 requests/s limit respected. */
export async function toastOrdersForDay(host: string, token: string, guid: string, businessDate: string, deadline?: number): Promise<TOrder[]> {
  const out: TOrder[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= 300; page++) {
    const q = new URLSearchParams({ businessDate, pageSize: '100', page: String(page) });
    const batch = await call<(TOrder & { guid?: string })[]>(`${host}/orders/v2/ordersBulk?${q}`, { headers: headers(token, guid) }, deadline);
    if (!Array.isArray(batch)) throw new ToastError('Toast returned orders in an unexpected format.', 502, 'SHAPE');
    let fresh = 0;
    for (const o of batch) { const id = o.guid ?? JSON.stringify(o).slice(0, 200); if (!seen.has(id)) { seen.add(id); out.push(o); fresh++; } }
    if (batch.length < 100 || fresh === 0) return out;
    await sleep(250);
  }
  throw new ToastError('Too many orders in one day to read.', 413, 'TOO_MANY');
}

export async function toastMenus(host: string, token: string, guid: string, deadline?: number): Promise<TMenus> {
  return call<TMenus>(`${host}/menus/v2/menus`, { headers: headers(token, guid) }, deadline);
}

/** Name of a location (needs the restaurants:read scope; null if not granted). */
export async function toastRestaurantName(host: string, token: string, guid: string): Promise<string | null> {
  try {
    const r = await call<{ general?: { name?: string } }>(`${host}/restaurants/v1/restaurants/${encodeURIComponent(guid)}`, { headers: headers(token, guid) });
    return r.general?.name?.slice(0, 200) ?? null;
  } catch { return null; }
}

import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { publicEnv } from '@/lib/env';
import type { Database } from './database.types';
import { safeNext } from '@/lib/auth/validation';

// Paths anyone can open. Everything else requires a signed-in user.
const PUBLIC_PATHS = ['/login', '/signup', '/forgot-password', '/check-email', '/auth/', '/api/cron/', '/api/stripe/', '/invite/', '/api/recap/unsubscribe'];  // /api/cron/ and /api/stripe/ check their own secret / signature; the unsubscribe link its own signature
// Signed-in users are sent from these to the app.
const GUEST_ONLY = ['/login', '/signup', '/forgot-password'];

const matches = (path: string, list: string[]) =>
  list.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p || path.startsWith(`${p}/`)));

// Refreshes the Supabase session cookie on every request and does an optimistic
// redirect for signed-out users. Real authorization is enforced by the server
// pages (getClaims) and by row-level security in the database.
export async function updateSession(request: NextRequest) {
  // Pass the page address to the server so it can enforce billing access per page (set here, so a browser can't fake it).
  const forward = () => {
    const headers = new Headers(request.headers);
    headers.set('x-mv-path', request.nextUrl.pathname);
    return NextResponse.next({ request: { headers } });
  };
  let response = forward();

  const supabase = createServerClient<Database>(publicEnv.supabaseUrl, publicEnv.supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = forward();
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([k, v]) => response.headers.set(k, v));
      },
    },
  });

  // Do not run code between createServerClient and getClaims (session refresh happens here).
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const path = request.nextUrl.pathname;

  const redirectTo = (pathname: string, params?: Record<string, string>) => {
    const url = request.nextUrl.clone();
    url.pathname = pathname;
    url.search = '';
    for (const [k, v] of Object.entries(params ?? {})) url.searchParams.set(k, v);
    const r = NextResponse.redirect(url);
    // Keep any refreshed session cookies.
    response.cookies.getAll().forEach((c) => r.cookies.set(c));
    return r;
  };

  if (!signedIn && !matches(path, PUBLIC_PATHS)) {
    return redirectTo('/login', path === '/' ? {} : { next: path + request.nextUrl.search });
  }
  if (signedIn && matches(path, GUEST_ONLY)) {
    // Already signed in: go where the link meant to send them (e.g. an invitation), not always the Overview.
    const next = new URL(safeNext(request.nextUrl.searchParams.get('next')), request.nextUrl.origin);
    return redirectTo(next.pathname, Object.fromEntries(next.searchParams));
  }
  return response;
}

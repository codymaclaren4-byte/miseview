// Pure helpers (no I/O): scrubbing error messages, founder check.
export function scrub(s: string): string {
  return s
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\b(sk|rk|pk|whsec|sb_secret|sb_publishable|eyJ)[\w.-]{8,}/g, '[secret]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[token]')
    .replace(/\d{6,}/g, '[number]')
    .slice(0, 500);
}

/** Founder-only pages (ADMIN_EMAILS, comma separated). */
export const isAdmin = (email: string | null | undefined) =>
  !!email && (process.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean).includes(email.toLowerCase());

/** A page address safe to store: no query string, ids and secret links (invites) replaced by placeholders. */
export function scrubPath(route: string | null): string | null {
  if (!route) return null;
  return route.split(/[?#]/)[0]
    .replace(/^\/invite\/[^/]+/, '/invite/:token')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/[A-Za-z0-9_-]{24,}/g, ':token')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, ':email')
    .slice(0, 200);
}

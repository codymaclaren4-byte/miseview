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

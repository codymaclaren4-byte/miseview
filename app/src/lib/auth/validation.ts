import { z } from 'zod';

// Matches the Supabase project settings: at least 10 characters with
// lowercase, uppercase and a digit.
export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters.')
  .max(72, 'Use 72 characters or fewer.')
  .regex(/[a-z]/, 'Include a lowercase letter.')
  .regex(/[A-Z]/, 'Include an uppercase letter.')
  .regex(/[0-9]/, 'Include a number.');

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'That email address is too long.')
  .pipe(z.email('Enter a valid email address.'));

export const nameSchema = z.string().trim().min(1, 'Enter your name.').max(120, 'Use 120 characters or fewer.');

/**
 * Only allow same-site relative paths as post-login destinations
 * (prevents open redirects such as ?next=//evil.example).
 */
export function safeNext(next: unknown, fallback = '/'): string {
  if (typeof next !== 'string' || next.length > 2000) return fallback;
  // Browsers drop tabs/newlines and treat "\" as "/", so "/\t/evil.com" or "/\evil.com" would leave the site.
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return fallback;
  if (!next.startsWith('/') || next.startsWith('//')) return fallback;
  try {
    const base = 'https://app.invalid';
    const u = new URL(next, base);
    if (u.origin !== base) return fallback;
    return u.pathname + u.search + u.hash;
  } catch {
    return fallback;
  }
}

import type { NextConfig } from 'next';

// Content Security Policy (production builds; the dev server needs eval for live reloading). The browser only talks to
// this app and Supabase (data, file uploads, signed image links). Stripe, Google and Square are reached by redirect after
// a form or server action, so they appear only in form-action. Next.js adds small inline scripts, hence 'unsafe-inline'
// for scripts and styles (no eval, no outside script hosts).
const supabase = (() => { try { return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').origin; } catch { return ''; } })();
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${supabase}`,
  "font-src 'self' data:",
  `connect-src 'self' ${supabase} ${supabase.replace(/^https:/, 'wss:')}`,
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  `form-action 'self' ${supabase} https://checkout.stripe.com https://billing.stripe.com https://accounts.google.com https://connect.squareup.com https://connect.squareupsandbox.com`,
  'upgrade-insecure-requests',
].join('; ');

const securityHeaders = [
  ...(process.env.NODE_ENV === 'production' ? [{ key: 'Content-Security-Policy', value: csp }] : []),
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The repo root has its own package-lock (Supabase CLI); the app is its own project.
  turbopack: { root: __dirname },
  // Development only: lets a second local test account run at 127.0.0.1 (separate cookies from localhost).
  // Without this the dev server blocks the page scripts there and no button works. Ignored in production.
  allowedDevOrigins: ['127.0.0.1'],
  // Sales CSV imports are sent to a server action (max 5 MB; files are checked again on the server).
  experimental: { serverActions: { bodySizeLimit: '6mb' } },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;

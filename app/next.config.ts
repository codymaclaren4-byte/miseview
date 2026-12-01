import type { NextConfig } from 'next';

const securityHeaders = [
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

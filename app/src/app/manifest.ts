import type { MetadataRoute } from 'next';

// Lets MiseView be installed like an app: on iPhone (Safari → Share → Add to Home Screen) and Android/desktop Chrome.
// Opens full screen from its own icon. Served at /manifest.webmanifest without sign-in (see the proxy matcher).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'MiseView',
    short_name: 'MiseView',
    description: 'Restaurant food costs: invoices, recipes, menu profitability and your weekly P&L.',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#0b1626',
    theme_color: '#081426',
    categories: ['business', 'food', 'productivity'],
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Upload invoices', url: '/invoices/new', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
      { name: 'Weekly P&L', url: '/pnl', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
    ],
  };
}

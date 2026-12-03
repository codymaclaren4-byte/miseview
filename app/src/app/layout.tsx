import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'MiseView', template: '%s · MiseView' },
  description: 'Restaurant financial intelligence: invoices, recipes and menu profitability.',
  robots: { index: false, follow: false },
  icons: { icon: [{ url: '/favicon.svg', type: 'image/svg+xml' }, { url: '/favicon-32.png', sizes: '32x32' }], apple: '/apple-touch-icon.png' },
  // Installed on an iPhone home screen: opens full screen, named MiseView, dark status bar to match the app.
  appleWebApp: { capable: true, title: 'MiseView', statusBarStyle: 'black' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { themeColor: '#081426' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">Skip to content</a>
        {children}
      </body>
    </html>
  );
}

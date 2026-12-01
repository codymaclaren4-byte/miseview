import Link from 'next/link';
import Image from 'next/image';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-shell">
      <header className="auth-top">
        <a href="https://miseview.com" aria-label="MiseView home">
          <Image src="/logo-wordmark.png" alt="MiseView" width={1079} height={169} className="auth-logo" priority />
        </a>
      </header>
      <main id="main" className="auth-main">
        <div className="auth-card">{children}</div>
      </main>
      <footer className="auth-foot fine">
        <a href="https://miseview.com/privacy">Privacy</a>
        <a href="https://miseview.com/terms">Terms</a>
        <a href="https://miseview.com/contact?topic=support">Support</a>
        <Link href="/login">Log in</Link>
      </footer>
    </div>
  );
}

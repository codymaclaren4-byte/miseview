import Link from 'next/link';

export default function NotFound() {
  return (
    <main id="main" className="auth-shell">
      <div className="auth-main">
        <div className="auth-card">
          <p className="eyebrow">Not found</p>
          <h1 className="h3">We couldn’t find that page</h1>
          <p className="muted auth-sub">Check the address, or go back to MiseView.</p>
          <Link className="btn" href="/">Go to MiseView</Link>
        </div>
      </div>
    </main>
  );
}

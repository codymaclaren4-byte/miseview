import type { Metadata } from 'next';
import Image from 'next/image';
import { redirect } from 'next/navigation';
import { getMemberships } from '@/lib/workspace';
import { OnboardingForm } from './OnboardingForm';

export const metadata: Metadata = { title: 'Set up your restaurant' };

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await getMemberships();
  if (!m) redirect('/login');
  const sp = await searchParams;
  // Existing members only come here on purpose (to add another restaurant).
  if (m.orgs.length > 0 && sp.add !== '1') redirect('/');
  const firstName = m.user.fullName?.split(' ')[0];
  return (
    <div className="auth-shell">
      <header className="auth-top">
        <Image src="/logo-wordmark.png" alt="MiseView" width={1079} height={169} className="auth-logo" priority />
      </header>
      <main id="main" className="auth-main">
        <div className="auth-card">
          <p className="eyebrow">Restaurant setup</p>
          <h1 className="h3">{firstName ? `Welcome, ${firstName}.` : 'Welcome.'} Tell us about your restaurant.</h1>
          <p className="muted auth-sub">{sp.deleted ? 'Your restaurant was deleted. ' : ''}You can add more locations and invite your team afterwards.</p>
          <OnboardingForm />
          <form action="/auth/signout" method="post" className="auth-alt">
            <span className="muted small">Signed in as {m.user.email ?? 'this account'}. Not you?</span>{' '}
            <button type="submit" className="link-btn">Sign out</button>
          </form>
        </div>
      </main>
    </div>
  );
}

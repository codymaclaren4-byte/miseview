import type { Metadata } from 'next';
import Link from 'next/link';
import { SignupForm } from './SignupForm';
import { GoogleButton } from '../GoogleButton';
import { googleEnabled } from '@/lib/auth/providers';
import { safeNext } from '@/lib/auth/validation';

export const metadata: Metadata = { title: 'Create your account' };

export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  // Coming from an invitation: after signing up, go back to it instead of setting up a new restaurant.
  const next = safeNext(sp.next) === '/' ? '/onboarding' : safeNext(sp.next);
  const google = await googleEnabled();
  return (
    <>
      <p className="eyebrow">Get started</p>
      <h1 className="h3">Create your MiseView account</h1>
      <p className="muted auth-sub">You’ll set up your restaurant next, then start a 14-day free trial.</p>
      <GoogleButton next={next} label="Sign up with Google" enabled={google} />
      <SignupForm next={next} />
      <p className="auth-alt">
        Already have an account? <Link className="inline-link" href={next === '/onboarding' ? '/login' : `/login?next=${encodeURIComponent(next)}`}>Log in</Link>
      </p>
      <p className="fine auth-legal">
        By creating an account you agree to the <a className="inline-link" href="https://miseview.com/terms">Terms</a> and{' '}
        <a className="inline-link" href="https://miseview.com/privacy">Privacy Policy</a>.
      </p>
    </>
  );
}

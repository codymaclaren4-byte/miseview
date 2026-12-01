import type { Metadata } from 'next';
import Link from 'next/link';
import { LoginForm } from './LoginForm';
import { safeNext } from '@/lib/auth/validation';
import { GoogleButton } from '../GoogleButton';
import { googleEnabled } from '@/lib/auth/providers';

export const metadata: Metadata = { title: 'Log in' };

const NOTICES: Record<string, string> = {
  'link-expired': 'That sign-in didn’t finish (the link expired, was already used, or was opened in a different browser). Please try again.',
  'signed-out': 'You’ve been logged out.',
  'account-deleted': 'Your login has been deleted.',
  'google-cancelled': 'Google sign-in was cancelled or didn’t finish. Please try again, or use your email and password.',
  'confirm-failed': 'We couldn’t confirm that link. Please try again, or request a new one.',
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const notice = sp.notice ? NOTICES[sp.notice] : undefined;
  const google = await googleEnabled();
  return (
    <>
      <p className="eyebrow">Log in</p>
      <h1 className="h3">Welcome back</h1>
      {notice && <p className="notice">{notice}</p>}
      <GoogleButton next={safeNext(sp.next)} label="Continue with Google" enabled={google} />
      <LoginForm next={safeNext(sp.next)} />
      <p className="auth-alt">
        New to MiseView? <Link className="inline-link" href="/signup">Create an account</Link>
      </p>
    </>
  );
}

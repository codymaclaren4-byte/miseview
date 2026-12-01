import type { Metadata } from 'next';
import Link from 'next/link';
import { LoginForm } from './LoginForm';
import { safeNext } from '@/lib/auth/validation';

export const metadata: Metadata = { title: 'Log in' };

const NOTICES: Record<string, string> = {
  'link-expired': 'That link has expired or was already used. Please log in, or request a new link.',
  'signed-out': 'You’ve been logged out.',
  'confirm-failed': 'We couldn’t confirm that link. Please try again, or request a new one.',
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const notice = sp.notice ? NOTICES[sp.notice] : undefined;
  return (
    <>
      <p className="eyebrow">Log in</p>
      <h1 className="h3">Welcome back</h1>
      {notice && <p className="notice">{notice}</p>}
      <LoginForm next={safeNext(sp.next)} />
      <p className="auth-alt">
        New to MiseView? <Link className="inline-link" href="/signup">Create an account</Link>
      </p>
    </>
  );
}

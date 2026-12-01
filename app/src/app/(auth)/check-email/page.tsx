import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Check your email' };

export default async function CheckEmailPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const email = typeof sp.email === 'string' && sp.email.length <= 254 ? sp.email : null;
  const reset = sp.reason === 'reset';
  return (
    <>
      <p className="eyebrow">Check your email</p>
      <h1 className="h3">{reset ? 'Reset link sent' : 'Confirm your email'}</h1>
      <p className="muted auth-sub">
        {reset
          ? <>If an account exists for {email ? <strong>{email}</strong> : 'that address'}, we’ve sent a link to choose a new password.</>
          : <>We’ve sent a confirmation link to {email ? <strong>{email}</strong> : 'your email'}. Open it on this device to finish creating your account.</>}
      </p>
      <ul className="tips fine">
        <li>The link expires after 1 hour.</li>
        <li>Can’t find it? Check your spam or promotions folder.</li>
      </ul>
      <p className="auth-alt"><Link className="inline-link" href="/login">Back to log in</Link></p>
    </>
  );
}

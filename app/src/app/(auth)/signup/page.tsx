import type { Metadata } from 'next';
import Link from 'next/link';
import { SignupForm } from './SignupForm';
import { GoogleButton } from '../GoogleButton';
import { googleEnabled } from '@/lib/auth/providers';

export const metadata: Metadata = { title: 'Create your account' };

export default async function SignupPage() {
  const google = await googleEnabled();
  return (
    <>
      <p className="eyebrow">Get started</p>
      <h1 className="h3">Create your MiseView account</h1>
      <p className="muted auth-sub">You’ll set up your restaurant next. Free during the private beta.</p>
      <GoogleButton next="/onboarding" label="Sign up with Google" enabled={google} />
      <SignupForm />
      <p className="auth-alt">
        Already have an account? <Link className="inline-link" href="/login">Log in</Link>
      </p>
      <p className="fine auth-legal">
        By creating an account you agree to the <a className="inline-link" href="https://miseview.com/terms">Terms</a> and{' '}
        <a className="inline-link" href="https://miseview.com/privacy">Privacy Policy</a>.
      </p>
    </>
  );
}

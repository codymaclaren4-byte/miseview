'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { requestPasswordReset } from '../actions';
import { Field, FormError } from '@/components/Field';

export default function ForgotPasswordPage() {
  const [state, action, pending] = useActionState(requestPasswordReset, undefined);
  return (
    <>
      <title>Reset your password · MiseView</title>
      <p className="eyebrow">Password reset</p>
      <h1 className="h3">Forgot your password?</h1>
      <p className="muted auth-sub">Enter your email and we’ll send you a link to choose a new one.</p>
      <form action={action} className="auth-form" noValidate>
        <Field label="Email" name="email" type="email" autoComplete="email" required
          defaultValue={state?.values?.email} errors={state?.fieldErrors?.email} />
        <FormError message={state?.error} />
        <button className="btn btn-block" type="submit" disabled={pending}>{pending ? 'Sending…' : 'Send reset link'}</button>
      </form>
      <p className="auth-alt"><Link className="inline-link" href="/login">Back to log in</Link></p>
    </>
  );
}

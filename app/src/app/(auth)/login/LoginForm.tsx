'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { signIn } from '../actions';
import { Field, FormError } from '@/components/Field';

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signIn, undefined);
  return (
    <form action={action} className="auth-form" noValidate>
      <input type="hidden" name="next" value={next} />
      <Field label="Email" name="email" type="email" autoComplete="email" required
        defaultValue={state?.values?.email} errors={state?.fieldErrors?.email} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required
        errors={state?.fieldErrors?.password} />
      <FormError message={state?.error} />
      <button className="btn btn-block" type="submit" disabled={pending}>{pending ? 'Logging in…' : 'Log in'}</button>
      <Link className="inline-link small" href="/forgot-password">Forgot your password?</Link>
    </form>
  );
}

'use client';

import { useActionState } from 'react';
import { signUp } from '../actions';
import { Field, FormError } from '@/components/Field';

export function SignupForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signUp, undefined);
  return (
    <form action={action} className="auth-form" noValidate>
      <input type="hidden" name="next" value={next} />
      {/* Honeypot: hidden from people (and screen readers); bots that fill every field are turned away. */}
      <div className="hp" aria-hidden="true"><label>Leave this empty<input name="hp_leave_empty" tabIndex={-1} autoComplete="off" /></label></div>
      <Field label="Your name" name="fullName" autoComplete="name" required maxLength={120}
        defaultValue={state?.values?.fullName} errors={state?.fieldErrors?.fullName} />
      <Field label="Work email" name="email" type="email" autoComplete="email" required
        defaultValue={state?.values?.email} errors={state?.fieldErrors?.email} />
      <Field label="Password" name="password" type="password" autoComplete="new-password" required minLength={10}
        hint="At least 10 characters, with uppercase, lowercase and a number."
        errors={state?.fieldErrors?.password} />
      <FormError message={state?.error} />
      <button className="btn btn-block" type="submit" disabled={pending}>{pending ? 'Creating account…' : 'Create account'}</button>
    </form>
  );
}

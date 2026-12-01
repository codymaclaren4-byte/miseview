'use client';

import { useActionState } from 'react';
import { updatePassword } from '../actions';
import { Field, FormError } from '@/components/Field';

export default function ResetPasswordPage() {
  const [state, action, pending] = useActionState(updatePassword, undefined);
  return (
    <>
      <title>Choose a new password · MiseView</title>
      <p className="eyebrow">Password reset</p>
      <h1 className="h3">Choose a new password</h1>
      <form action={action} className="auth-form" noValidate>
        <Field label="New password" name="password" type="password" autoComplete="new-password" required minLength={10}
          hint="At least 10 characters, with uppercase, lowercase and a number."
          errors={state?.fieldErrors?.password} />
        <Field label="Confirm new password" name="confirm" type="password" autoComplete="new-password" required
          errors={state?.fieldErrors?.confirm} />
        <FormError message={state?.error} />
        <button className="btn btn-block" type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save new password'}</button>
      </form>
    </>
  );
}

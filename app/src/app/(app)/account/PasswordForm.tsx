'use client';

import { useActionState, useState, useTransition } from 'react';
import { Field, FormError } from '@/components/Field';
import { changePassword, emailPasswordLink } from './password-actions';

/** Account page: change the password (needs the current one), or email a link to set/reset it. */
export function PasswordForm({ hasPassword, email }: { hasPassword: boolean; email: string }) {
  const [state, action, pending] = useActionState(changePassword, undefined);
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<{ ok: boolean; error?: string } | null>(null);
  const [sending, start] = useTransition();
  const sendLink = () => start(async () => setLink(await emailPasswordLink()));

  const linkPart = (
    <p className="small">
      {link?.ok
        ? <span role="status">Sent. Check {email} for a link to choose a new password (it works once, for a short time).</span>
        : <><button type="button" className="link-btn" disabled={sending} onClick={sendLink}>{sending ? 'Sending…' : hasPassword ? 'Forgot it? Email me a reset link' : 'Email me a link to set a password'}</button>
          {link?.error && <span className="err-msg" role="alert"> {link.error}</span>}</>}
    </p>
  );

  if (!hasPassword) {
    return (<><p className="small">You log in with Google. You can also set a password, so you can log in with {email} and a password.</p>{linkPart}</>);
  }
  if (state?.ok) return <p className="notice ok" role="status">Password changed. Other devices were logged out.</p>;
  if (!open) return (<><p><button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>Change password</button></p>{linkPart}</>);
  return (
    <>
      <form action={action} className="auth-form" noValidate>
        <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
        <Field label="Current password" name="current" type="password" autoComplete="current-password" required errors={state?.fieldErrors?.current} />
        <Field label="New password" name="password" type="password" autoComplete="new-password" required minLength={10}
          hint="At least 10 characters, with uppercase, lowercase and a number." errors={state?.fieldErrors?.password} />
        <Field label="Confirm new password" name="confirm" type="password" autoComplete="new-password" required errors={state?.fieldErrors?.confirm} />
        <FormError message={state?.error} />
        <div className="form-actions">
          <button className="btn" type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save new password'}</button>
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
        </div>
      </form>
      {linkPart}
    </>
  );
}

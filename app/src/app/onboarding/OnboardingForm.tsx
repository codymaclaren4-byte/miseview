'use client';

import { useActionState } from 'react';
import { createRestaurant } from './actions';
import { Field, FormError } from '@/components/Field';
import { TIMEZONES } from '@/lib/timezones';

export function OnboardingForm() {
  const [state, action, pending] = useActionState(createRestaurant, undefined);
  const tzErr = state?.fieldErrors?.timezone;
  return (
    <form action={action} className="auth-form" noValidate>
      <Field label="Restaurant or company name" name="name" required maxLength={120} autoComplete="organization"
        placeholder="e.g. Harbor Street Kitchen" defaultValue={state?.values?.name} errors={state?.fieldErrors?.name} />
      <Field label="First location" name="locationName" required maxLength={120}
        placeholder="e.g. Downtown" hint="If you have one restaurant, use its neighborhood or street."
        defaultValue={state?.values?.locationName} errors={state?.fieldErrors?.locationName} />
      <label className="f" htmlFor="f-timezone">
        <span>Time zone</span>
        <select id="f-timezone" name="timezone" defaultValue={state?.values?.timezone ?? 'America/New_York'} aria-invalid={tzErr ? true : undefined}>
          {TIMEZONES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
        {tzErr && <span className="err-msg" role="alert">{tzErr[0]}</span>}
      </label>
      <label className="check small">
        <input type="checkbox" name="agree" required />
        <span>I agree to the <a className="inline-link" href="https://miseview.com/terms" target="_blank" rel="noopener">Terms of Service</a> and <a className="inline-link" href="https://miseview.com/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span>
      </label>
      <FormError message={state?.error} />
      <button className="btn btn-block" type="submit" disabled={pending}>{pending ? 'Setting up…' : 'Create restaurant'}</button>
    </form>
  );
}

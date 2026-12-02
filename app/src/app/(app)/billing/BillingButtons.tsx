'use client';

import { useState, useTransition } from 'react';
import { openPortal, startCheckout } from './actions';

export function SubscribeButton({ label, interval, ghost = false, consent = false }: { label: string; interval: 'month' | 'year'; ghost?: boolean; consent?: boolean }) {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="inline-edit wrap">
      <button type="button" className={ghost ? 'btn btn-ghost' : 'btn'} disabled={pending || !consent} onClick={() => start(async () => { const r = await startCheckout(interval, consent); if (r && !r.ok) setErr(r.error); })}>{pending ? 'Opening secure checkout…' : label}</button>
      {err && <span className="err-msg">{err}</span>}
    </div>
  );
}

export function PortalButton() {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="inline-edit wrap">
      <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => start(async () => { const r = await openPortal(); if (r && !r.ok) setErr(r.error); })}>{pending ? 'Opening…' : 'Manage billing'}</button>
      {err && <span className="err-msg">{err}</span>}
    </div>
  );
}

/** Monthly / annual choice with the automatic-renewal terms shown, and agreed to, before checkout. */
export function PlanChoices(p: { monthText: string; yearText: string; monthTotal: string; yearTotal: string; yearSaves: string; n: number; firstTrial: boolean; trialDays: number; firstCharge: string; betaYearTotal?: string | null }) {
  const [consent, setConsent] = useState(false);
  const label = p.firstTrial ? `Start ${p.trialDays}-day free trial` : '';
  return (
    <>
      <label className="check small renewal-consent">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>
          I understand my subscription <strong>renews automatically</strong> every month (or every year on the annual plan) at the price shown, plus any sales tax, until I cancel.
          {p.firstTrial ? <> My card will be charged on <strong>{p.firstCharge}</strong> unless I cancel before then.</> : null}
          {' '}I can cancel any time in Billing → Manage billing. I agree to the <a className="inline-link" href="https://miseview.com/terms" target="_blank" rel="noopener">Terms of Service</a>.
        </span>
      </label>
      <div className="plan-choices">
        <div className="plan-choice">
          <p className="label-head">Monthly</p>
          <p className="plan-price tnum">{p.monthText}<small> / location / month</small></p>
          <p className="muted small">{p.n} location{p.n === 1 ? '' : 's'}: {p.monthTotal} a month.</p>
          <SubscribeButton interval="month" consent={consent} label={label || 'Subscribe monthly'} />
        </div>
        <div className="plan-choice">
          <p className="label-head">Annual</p>
          <p className="plan-price tnum">{p.yearText}<small> / location / year</small></p>
          <p className="muted small">{p.n} location{p.n === 1 ? '' : 's'}: {p.yearTotal} a year, paid once. Saves {p.yearSaves} a year.{p.betaYearTotal ? <> <strong>Beta restaurant:</strong> a further $100 off every year is applied automatically at checkout ({p.betaYearTotal} a year before tax).</> : null}</p>
          <SubscribeButton interval="year" ghost consent={consent} label={label || 'Subscribe yearly'} />
        </div>
      </div>
    </>
  );
}

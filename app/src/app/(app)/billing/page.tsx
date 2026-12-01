import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { adminClient } from '@/lib/supabase/admin';
import { formatDate, formatMoney } from '@/core/format';
import { Decimal } from '@/core/decimal';
import { finishCheckout, stripeClient, stripeIsTest, syncQuantity } from '@/lib/billing/stripe';
import { PortalButton, SubscribeButton } from './BillingButtons';
import { daysUntil, isFuture } from '@/lib/billing/days';

export const metadata: Metadata = { title: 'Billing' };

const STATUS: Record<string, { label: string; cls: string }> = {
  beta: { label: 'Complimentary', cls: 'badge-ok' }, trialing: { label: 'Free trial', cls: 'badge-info' }, active: { label: 'Active', cls: 'badge-ok' },
  past_due: { label: 'Payment failed', cls: 'badge-bad' }, unpaid: { label: 'Unpaid', cls: 'badge-bad' }, canceled: { label: 'Cancelled', cls: 'badge-neutral' },
  incomplete: { label: 'Trial not started', cls: 'badge-warn' }, incomplete_expired: { label: 'Checkout expired', cls: 'badge-neutral' }, paused: { label: 'Paused', cls: 'badge-warn' },
};

export default async function BillingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') redirect('/');
  const isOwner = ws.org.role === 'owner';
  const sp = await searchParams;
  const stripe = stripeClient();
  let notice: { ok: boolean; text: string } | null = null;
  if (stripe && isOwner) {
    if (sp.checkout === 'done' && sp.session_id) {
      try { notice = (await finishCheckout(stripe, sp.session_id, ws.org.id)) ? { ok: true, text: 'You’re subscribed. Thank you!' } : null; } catch { notice = { ok: true, text: 'Payment received. Your subscription will show here in a moment.' }; }
    } else if (sp.checkout === 'cancelled') notice = { ok: false, text: 'Checkout was cancelled. Nothing was charged.' };
    try { await syncQuantity(stripe, ws.org.id); } catch { /* shown next time */ }
  }
  const db = adminClient();
  const [{ data: sub }, { data: plan }, { count: locations }] = await Promise.all([
    db.from('subscriptions').select('status, plan_code, quantity, current_period_end, trial_ends_at, cancel_at, cancel_at_period_end, last_payment_error, stripe_subscription_id').eq('org_id', ws.org.id).single(),
    db.from('plans').select('code, price_cents_per_location, trial_days').in('code', ['standard', 'standard_annual']),
    db.from('locations').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('active', true),
  ]);
  const monthly = plan?.find((x) => x.code === 'standard');
  const annual = plan?.find((x) => x.code === 'standard_annual');
  const per = new Decimal(monthly?.price_cents_per_location ?? 17900).dividedBy(100);
  const perYear = new Decimal(annual?.price_cents_per_location ?? 214800).dividedBy(100);
  const isAnnual = sub?.plan_code === 'standard_annual';
  const trialDaysOffer = monthly?.trial_days ?? 14;
  const n = Math.max(1, locations ?? 1);
  const st = STATUS[sub?.status ?? ''] ?? { label: sub?.status ?? 'Unknown', cls: 'badge-neutral' };
  const daysLeft = sub?.trial_ends_at ? daysUntil(sub.trial_ends_at) : null;
  const trialOn = !!sub?.trial_ends_at && isFuture(sub.trial_ends_at);
  const hasStripeSub = !!sub?.stripe_subscription_id && sub.status !== 'canceled' && sub.status !== 'incomplete_expired';
  // One free trial per restaurant (not again after a subscription existed).
  const firstTrial = !sub?.stripe_subscription_id && sub?.status !== 'canceled';

  return (
    <div className="page narrow-wide">
      <header className="page-head">
        <p className="eyebrow">Workspace</p>
        <h1 className="h3">Billing</h1>
        <p className="muted small">{formatMoney(per)} per location per month, or {formatMoney(perYear)} per location per year. {trialDaysOffer}-day free trial. Cancel anytime. Payments are handled securely by Stripe; MiseView never sees your card.</p>
      </header>
      {notice && <p className={notice.ok ? 'notice ok' : 'notice'} role="status">{notice.text}</p>}
      {stripe && stripeIsTest() && <p className="notice warn-notice">Sandbox: payments here are practice only. Use Stripe’s test card 4242 4242 4242 4242, any future date, any 3 digits.</p>}
      {sub?.last_payment_error && <p className="notice warn-notice" role="alert">{sub.last_payment_error}</p>}

      <section className="equip-card billing-card" aria-labelledby="plan-h">
        <div className="panel-head"><h2 id="plan-h" className="h4">MiseView</h2><span className={`badge ${st.cls}`}>{st.label}</span></div>
        <dl className="facts">
          <div><dt>Locations</dt><dd className="tnum">{n}</dd></div>
          <div><dt>Per location</dt><dd className="tnum">{isAnnual ? formatMoney(perYear) : formatMoney(per)}<small className="muted"> {isAnnual ? '/yr' : '/mo'}</small></dd></div>
          <div><dt>{isAnnual ? 'Yearly total' : 'Monthly total'}</dt><dd className="tnum">{sub?.status === 'beta' ? 'Free' : formatMoney((isAnnual ? perYear : per).times(n))}</dd></div>
        </dl>
        <p className="small">
          {sub?.status === 'beta' && 'Complimentary account: free, nothing to do.'}
          {sub?.status === 'incomplete' && !hasStripeSub && `Start your ${trialDaysOffer}-day free trial: choose monthly or annual below. A card is needed to start; you won’t be charged until the trial ends, and you can cancel before then.`}
          {sub?.status === 'trialing' && daysLeft !== null && (hasStripeSub
            ? `Free trial: ${daysLeft} day${daysLeft === 1 ? '' : 's'} left. Your card is saved; the first charge is on ${formatDate(sub.trial_ends_at)}.`
            : trialOn ? `Free trial: ${daysLeft ? `${daysLeft} day${daysLeft === 1 ? '' : 's'} left` : 'last day'} (until ${formatDate(sub.trial_ends_at)}). Add a card any time; you won’t be charged until the trial ends.` : 'Your free trial has ended. Subscribe to keep using MiseView; your data is kept.')}
          {sub?.status === 'active' && sub.current_period_end && (sub.cancel_at_period_end || sub.cancel_at
            ? `Cancelled: MiseView stays on until ${formatDate(sub.cancel_at ?? sub.current_period_end)}. You can undo this in Manage billing.`
            : `Next charge on ${formatDate(sub.current_period_end)}.`)}
          {sub?.status === 'past_due' && 'The last payment didn’t go through. Update your card in Manage billing; MiseView stays on for 7 days.'}
          {(sub?.status === 'canceled' || sub?.status === 'unpaid' || sub?.status === 'incomplete_expired') && 'Your subscription isn’t active. Subscribe again to keep using MiseView; your data is kept.'}
        </p>
        {!stripe ? <p className="muted small">Billing isn’t set up on this MiseView server yet.</p> : !isOwner ? <p className="muted small">Only the owner can change billing.</p> : sub?.status === 'beta' ? null : (
          <>
            {!hasStripeSub && (
              <div className="plan-choices">
                <div className="plan-choice">
                  <p className="label-head">Monthly</p>
                  <p className="plan-price tnum">{formatMoney(per)}<small> / location / month</small></p>
                  <p className="muted small">{n} location{n === 1 ? '' : 's'}: {formatMoney(per.times(n))} a month.</p>
                  <SubscribeButton interval="month" label={firstTrial ? `Start ${trialDaysOffer}-day free trial` : 'Subscribe monthly'} />
                </div>
                <div className="plan-choice">
                  <p className="label-head">Annual</p>
                  <p className="plan-price tnum">{formatMoney(perYear)}<small> / location / year</small></p>
                  <p className="muted small">{n} location{n === 1 ? '' : 's'}: {formatMoney(perYear.times(n))} a year, paid once. Saves {formatMoney(per.times(12).minus(perYear).times(n))} a year. Beta restaurants: enter your code at checkout to save more.</p>
                  <SubscribeButton interval="year" ghost label={firstTrial ? `Start ${trialDaysOffer}-day free trial` : 'Subscribe yearly'} />
                </div>
              </div>
            )}
            {(hasStripeSub || sub?.status === 'canceled') && <div className="form-actions"><PortalButton /></div>}
          </>
        )}
      </section>
      <p className="fine">Adding or closing a location changes the total from the next bill (Stripe prorates the difference). You can switch between monthly and annual in Manage billing. Sales tax, where it applies, is calculated and added by Stripe at checkout.</p>
    </div>
  );
}

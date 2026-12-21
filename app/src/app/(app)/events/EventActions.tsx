'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { PAYMENT_METHODS, type PaymentMethod } from '@/core/events';
import { deleteDraft, duplicateInvoice, markSent, recordPayment, removePayment, voidInvoice } from './actions';

type Panel = null | 'payment' | 'paid' | 'void' | 'delete';
export type ActionPayment = { id: string; kind: string; paidOn: string; amountText: string; method: string; reference: string | null };

export function EventActions({ id, status, balanceText, hasBalance, today, mailto, payments }: {
  id: string; status: 'draft' | 'sent' | 'paid' | 'void'; balanceText: string; hasBalance: boolean; today: string; mailto: string | null; payments: ActionPayment[];
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pay, setPay] = useState({ amount: '', paidOn: today, method: 'card' as PaymentMethod, kind: (status === 'draft' ? 'deposit' : 'payment') as 'deposit' | 'payment', reference: '' });
  const [reason, setReason] = useState('');
  const [pending, start] = useTransition();
  const live = status !== 'void';

  const run = (fn: () => Promise<{ ok: true; notice?: string; id?: string } | { ok: false; error: string }>, okText: string, after?: (r: { id?: string }) => void) => start(async () => {
    setMsg(null);
    const r = await fn();
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setPanel(null);
    setMsg({ ok: true, text: r.notice ? `${okText} ${r.notice}` : okText });
    setPay((x) => ({ ...x, amount: '', reference: '', kind: 'payment' }));
    // Reload without the one-time banner in the address (e.g. "Draft saved").
    if (after) after(r); else router.replace(`/events/${id}`, { scroll: false });
  });
  const toggle = (p: Panel) => { setPanel(panel === p ? null : p); setMsg(null); };

  return (
    <section className="equip-card ev-actions" aria-label="Invoice actions">
      <div className="ev-btns">
        <Link className="btn btn-ghost btn-sm" href={`/events/${id}/print`}>Preview / Print or save as PDF</Link>
        {status === 'draft' && <button type="button" className="btn btn-sm" disabled={pending} onClick={() => run(() => markSent(id), 'Marked as sent. It now counts in your sales on the event date.')}>Mark as sent</button>}
        {live && <button type="button" className="btn btn-ghost btn-sm" aria-expanded={panel === 'payment'} onClick={() => toggle('payment')}>Record payment</button>}
        {live && hasBalance && <button type="button" className="btn btn-ghost btn-sm" aria-expanded={panel === 'paid'} onClick={() => toggle('paid')}>Mark paid</button>}
        {mailto && live && <a className="btn btn-ghost btn-sm" href={mailto}>Email from my mail app</a>}
        <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => run(() => duplicateInvoice(id), 'Copied into a new draft.', (r) => r.id && router.push(`/events/${r.id}?saved=copy`))}>Duplicate</button>
        {live && <button type="button" className="btn btn-ghost btn-sm danger" aria-expanded={panel === 'void'} onClick={() => toggle('void')}>Void</button>}
        {status === 'draft' && <button type="button" className="btn btn-ghost btn-sm danger" aria-expanded={panel === 'delete'} onClick={() => toggle('delete')}>Delete draft</button>}
      </div>
      {mailto && live && <p className="fine">“Email from my mail app” opens a message to the customer in your own email. Save the invoice as a PDF first and attach it. MiseView doesn’t send it for you.</p>}

      {panel === 'payment' && (
        <div className="ev-panel">
          <div className="edit-grid">
            <label className="f"><span>Amount received</span><input inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} placeholder={`e.g. ${balanceText}`} /></label>
            <label className="f"><span>Date received</span><input type="date" value={pay.paidOn} max={today} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} /></label>
            <label className="f"><span>Method</span>
              <select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value as PaymentMethod })}>{(Object.keys(PAYMENT_METHODS) as PaymentMethod[]).map((m) => <option key={m} value={m}>{PAYMENT_METHODS[m]}</option>)}</select>
            </label>
            <label className="f"><span>Type</span>
              <select value={pay.kind} onChange={(e) => setPay({ ...pay, kind: e.target.value as 'deposit' | 'payment' })}><option value="deposit">Deposit</option><option value="payment">Payment</option></select>
            </label>
            <label className="f"><span>Reference (optional)</span><input maxLength={120} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} placeholder="Check #, last 4 digits…" /></label>
          </div>
          <p className="fine">For payments you took yourself (cash, check, your card terminal, bank transfer). MiseView doesn’t charge cards.</p>
          <button type="button" className="btn btn-sm" disabled={pending || !pay.amount.trim()} onClick={() => run(() => recordPayment(id, pay), 'Payment recorded.')}>{pending ? 'Saving…' : 'Save payment'}</button>
        </div>
      )}
      {panel === 'paid' && (
        <div className="ev-panel">
          <p className="small">Records a payment of the full balance, <strong>{balanceText}</strong>, and marks the invoice paid.</p>
          <div className="edit-grid">
            <label className="f"><span>Date received</span><input type="date" value={pay.paidOn} max={today} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} /></label>
            <label className="f"><span>Method</span>
              <select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value as PaymentMethod })}>{(Object.keys(PAYMENT_METHODS) as PaymentMethod[]).map((m) => <option key={m} value={m}>{PAYMENT_METHODS[m]}</option>)}</select>
            </label>
            <label className="f"><span>Reference (optional)</span><input maxLength={120} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></label>
          </div>
          <button type="button" className="btn btn-sm" disabled={pending} onClick={() => run(() => recordPayment(id, { ...pay, amount: '', kind: 'payment', payBalance: true }), 'Marked paid.')}>{pending ? 'Saving…' : 'Mark paid'}</button>
        </div>
      )}
      {panel === 'void' && (
        <div className="ev-panel">
          <p className="small">A void invoice stays on file but can’t be changed or paid, and no longer counts in your sales. This can’t be undone (you can duplicate it to start again).</p>
          <label className="f"><span>Reason</span><input maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Event cancelled" /></label>
          <button type="button" className="btn btn-sm danger" disabled={pending || reason.trim().length < 3} onClick={() => run(() => voidInvoice(id, reason), 'Invoice voided.')}>{pending ? 'Voiding…' : 'Void invoice'}</button>
        </div>
      )}
      {panel === 'delete' && (
        <div className="ev-panel">
          <p className="small">Delete this draft? It was never sent, so nothing else changes.</p>
          <button type="button" className="btn btn-sm danger" disabled={pending} onClick={() => run(() => deleteDraft(id), 'Draft deleted.', () => router.push('/events?deleted=1'))}>Yes, delete draft</button>{' '}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPanel(null)}>Keep it</button>
        </div>
      )}
      {msg && <p className={msg.ok ? 'notice ok' : 'err-msg'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      {payments.length > 0 && (
        <div>
          <h3 className="h5">Deposits and payments</h3>
          <ul className="plain-list">
            {payments.map((p) => (
              <li key={p.id} className="small">
                {p.paidOn} · {p.kind === 'deposit' ? 'Deposit' : 'Payment'} · <strong className="tnum">{p.amountText}</strong> · {PAYMENT_METHODS[p.method as PaymentMethod] ?? p.method}{p.reference ? ` · ${p.reference}` : ''}{' '}
                {live && <RemovePayment onRemove={() => run(() => removePayment(id, p.id), 'Payment removed.')} pending={pending} />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function RemovePayment({ onRemove, pending }: { onRemove: () => void; pending: boolean }) {
  const [confirm, setConfirm] = useState(false);
  if (!confirm) return <button type="button" className="link-btn small" onClick={() => setConfirm(true)}>Remove</button>;
  return <span><button type="button" className="link-btn small danger" disabled={pending} onClick={onRemove}>Yes, remove</button> <button type="button" className="link-btn small" onClick={() => setConfirm(false)}>Keep</button></span>;
}

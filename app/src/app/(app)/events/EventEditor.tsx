'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Decimal } from '@/core/decimal';
import { EVENT_CATEGORIES, eventTotals, parseInput, type EventCategory } from '@/core/events';
import { formatMoney } from '@/core/format';
import { saveInvoice, type InvoiceInput } from './actions';

export type EditorLine = { description: string; quantity: string; unitPrice: string; perPerson: boolean; category: EventCategory; taxable: boolean };
export type EditorValues = Omit<InvoiceInput, 'lines'> & { lines: EditorLine[] };

const blankLine = (over: Partial<EditorLine> = {}): EditorLine => ({ description: '', quantity: '1', unitPrice: '', perPerson: false, category: 'food', taxable: true, ...over });
const QUICK: { label: string; line: Partial<EditorLine> }[] = [
  { label: 'Per-person menu', line: { description: 'Dinner menu, per guest', perPerson: true, category: 'food' } },
  { label: 'Bar package', line: { description: 'Bar package', category: 'alcohol' } },
  { label: 'Room / venue fee', line: { description: 'Private room fee', category: 'not_sales', taxable: false } },
];

const dec = (s: string, kind: 'money' | 'percent' | 'quantity') => {
  const r = parseInput(s, kind);
  return r && !('error' in r) ? r : null;
};
function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function EventEditor({ initial, locations, paid, readOnly, isNew, currency }: {
  initial: EditorValues; locations: { id: string; name: string }[]; paid: string; readOnly: boolean; isNew: boolean; currency: string;
}) {
  const router = useRouter();
  const [v, setV] = useState<EditorValues>(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, start] = useTransition();
  const set = (patch: Partial<EditorValues>) => { setV((x) => ({ ...x, ...patch })); setDirty(true); };
  const setLine = (i: number, patch: Partial<EditorLine>) => set({ lines: v.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const money = (x: Decimal | string) => formatMoney(typeof x === 'string' ? x : x.toFixed(2), currency);

  // Live preview of the totals with the same engine the server uses (the server recalculates on save).
  const guests = useMemo(() => (/^\d{1,6}$/.test(v.guestCount ?? '') ? new Decimal(v.guestCount!) : null), [v.guestCount]);
  const t = useMemo(() => eventTotals({
    lines: v.lines.map((l) => ({ quantity: l.perPerson ? guests ?? new Decimal(0) : dec(l.quantity, 'quantity') ?? new Decimal(0), unitPrice: dec(l.unitPrice, 'money') ?? new Decimal(0), category: l.category, taxable: l.taxable })),
    discount: dec(v.discountValue ?? '', v.discountKind === 'percent' ? 'percent' : 'money') ? { kind: v.discountKind, value: dec(v.discountValue ?? '', v.discountKind === 'percent' ? 'percent' : 'money')! } : null,
    servicePct: dec(v.servicePct ?? '', 'percent'), serviceTaxable: v.serviceTaxable, taxPct: dec(v.taxPct ?? '', 'percent'),
    gratuity: dec(v.gratuityValue ?? '', v.gratuityKind === 'percent' ? 'percent' : 'money') ? { kind: v.gratuityKind, value: dec(v.gratuityValue ?? '', v.gratuityKind === 'percent' ? 'percent' : 'money')! } : null,
    payments: [new Decimal(paid)],
  }), [v, guests, paid]);

  const save = (then?: 'preview') => start(async () => {
    setMsg(null);
    const r = await saveInvoice(v);
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setDirty(false);
    if (then === 'preview') { router.push(`/events/${r.id}/print`); return; }
    if (isNew) { router.replace(`/events/${r.id}${r.notice ? `?notice=${encodeURIComponent(r.notice)}` : '?saved=1'}`); return; }
    setMsg({ ok: true, text: r.notice ?? 'Saved.' });
    router.refresh();
  });

  const field = (label: string, key: keyof EditorValues, props: React.InputHTMLAttributes<HTMLInputElement> = {}, cls = 'f') => (
    <label className={cls}><span>{label}</span>
      <input value={(v[key] as string) ?? ''} onChange={(e) => set({ [key]: e.target.value } as Partial<EditorValues>)} disabled={readOnly} {...props} />
    </label>
  );

  return (
    <div className="event-editor">
      <fieldset className="equip-card" disabled={readOnly}>
        <legend className="h4">Customer</legend>
        <div className="edit-grid">
          {field('Name', 'customerName', { maxLength: 120, placeholder: 'Who you’re billing', required: true })}
          {field('Company (optional)', 'customerCompany', { maxLength: 120 })}
          {field('Email (optional)', 'customerEmail', { type: 'email', maxLength: 254 })}
          {field('Phone (optional)', 'customerPhone', { type: 'tel', maxLength: 40 })}
          <label className="f wide2"><span>Billing address (optional)</span>
            <textarea rows={2} maxLength={400} value={v.billingAddress ?? ''} onChange={(e) => set({ billingAddress: e.target.value })} />
          </label>
        </div>
      </fieldset>

      <fieldset className="equip-card" disabled={readOnly}>
        <legend className="h4">Event and invoice</legend>
        <div className="edit-grid">
          {field('Event', 'eventName', { maxLength: 160, placeholder: 'e.g. Rehearsal dinner, office lunch', required: true })}
          {field('Event date', 'eventDate', { type: 'date', required: true })}
          {field('Guests', 'guestCount', { inputMode: 'numeric', placeholder: 'e.g. 40' })}
          <label className="f"><span>Location</span>
            <select value={v.locationId} onChange={(e) => set({ locationId: e.target.value })}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
          </label>
          {field('Invoice number', 'invoiceNumber', { maxLength: 40, placeholder: isNew ? 'Next number' : undefined })}
          {field('Issue date', 'issueDate', { type: 'date' })}
          <label className="f"><span>Due</span>
            <select value="" onChange={(e) => e.target.value && set({ dueDate: addDays(v.issueDate, Number(e.target.value)) })} aria-label="Payment terms">
              <option value="">Set terms…</option><option value="0">Due on receipt</option><option value="7">In 7 days</option><option value="14">In 14 days</option><option value="30">In 30 days</option>
            </select>
          </label>
          {field('Due date', 'dueDate', { type: 'date' })}
        </div>
      </fieldset>

      <fieldset className="equip-card" disabled={readOnly}>
        <legend className="h4">What you’re billing</legend>
        <p className="muted small">The category decides how each line counts in your sales: food counts toward food cost %, bar drinks are shown separately, and room fees, gift cards or merchandise don’t count as sales. Tick “per guest” to multiply the price by the guest count.</p>
        <div className="table-wrap">
          <table className="table compact ev-lines">
            <thead><tr><th scope="col">Description</th><th scope="col">Counts as</th><th scope="col" className="num">Qty</th><th scope="col" className="num">Price</th><th scope="col">Tax</th><th scope="col" className="num">Amount</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
            <tbody>
              {v.lines.map((l, i) => (
                <tr key={i}>
                  <td><input aria-label={`Line ${i + 1} description`} value={l.description} maxLength={300} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="e.g. Three-course dinner" /></td>
                  <td><select aria-label={`Line ${i + 1} category`} value={l.category} onChange={(e) => setLine(i, { category: e.target.value as EventCategory })}>
                    {(Object.keys(EVENT_CATEGORIES) as EventCategory[]).map((c) => <option key={c} value={c}>{c === 'not_sales' ? 'Not sales' : EVENT_CATEGORIES[c]}</option>)}
                  </select></td>
                  <td className="num">
                    {l.perPerson ? <span className="tnum">{guests ? guests.toFixed() : '—'}</span> : <input aria-label={`Line ${i + 1} quantity`} className="qty" inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />}
                    <label className="per-guest small"><input type="checkbox" checked={l.perPerson} onChange={(e) => setLine(i, { perPerson: e.target.checked })} /> per guest</label>
                  </td>
                  <td className="num"><input aria-label={`Line ${i + 1} price`} className="price" inputMode="decimal" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} placeholder="0.00" /></td>
                  <td><input type="checkbox" aria-label={`Line ${i + 1} taxable`} checked={l.taxable} onChange={(e) => setLine(i, { taxable: e.target.checked })} /></td>
                  <td className="num tnum">{money(t.lines[i]?.amount ?? new Decimal(0))}</td>
                  <td>{!readOnly && <button type="button" className="link-btn small danger" onClick={() => set({ lines: v.lines.filter((_, j) => j !== i) })}>Remove</button>}</td>
                </tr>
              ))}
              {!v.lines.length && <tr><td colSpan={7} className="muted">No lines yet. Add what you’re billing below.</td></tr>}
            </tbody>
          </table>
        </div>
        {!readOnly && (
          <div className="ev-add">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ lines: [...v.lines, blankLine()] })}>Add line</button>
            {QUICK.map((q) => <button key={q.label} type="button" className="btn btn-ghost btn-sm" onClick={() => set({ lines: [...v.lines, blankLine(q.line)] })}>+ {q.label}</button>)}
          </div>
        )}
      </fieldset>

      <div className="ev-two">
        <fieldset className="equip-card" disabled={readOnly}>
          <legend className="h4">Charges</legend>
          <div className="ev-charges">
            <label className="f"><span>Discount</span>
              <span className="ev-pair">
                <input inputMode="decimal" value={v.discountValue ?? ''} onChange={(e) => set({ discountValue: e.target.value })} placeholder="0" aria-label="Discount" />
                <select value={v.discountKind} onChange={(e) => set({ discountKind: e.target.value as 'amount' | 'percent' })} aria-label="Discount type"><option value="amount">$</option><option value="percent">%</option></select>
              </span>
            </label>
            <label className="f"><span>Service charge %</span><input inputMode="decimal" value={v.servicePct ?? ''} onChange={(e) => set({ servicePct: e.target.value })} placeholder="e.g. 20" /></label>
            <label className="f check-row"><input type="checkbox" checked={v.serviceTaxable} onChange={(e) => set({ serviceTaxable: e.target.checked })} /> <span>Charge sales tax on the service charge</span></label>
            <label className="f"><span>Sales tax % (on lines ticked “Tax”)</span><input inputMode="decimal" value={v.taxPct ?? ''} onChange={(e) => set({ taxPct: e.target.value })} placeholder="e.g. 8.875" /></label>
            <label className="f"><span>Gratuity</span>
              <span className="ev-pair">
                <input inputMode="decimal" value={v.gratuityValue ?? ''} onChange={(e) => set({ gratuityValue: e.target.value })} placeholder="0" aria-label="Gratuity" />
                <select value={v.gratuityKind} onChange={(e) => set({ gratuityKind: e.target.value as 'amount' | 'percent' })} aria-label="Gratuity type"><option value="amount">$</option><option value="percent">%</option></select>
              </span>
            </label>
          </div>
          <p className="muted small">Service charge counts as “not sales”; tax and gratuity are never sales (gratuity belongs to your staff).</p>
        </fieldset>

        <section className="equip-card ev-totals" aria-label="Totals">
          <dl>
            <div><dt>Subtotal</dt><dd className="tnum">{money(t.subtotal)}</dd></div>
            {t.discount.greaterThan(0) && <div><dt>Discount</dt><dd className="tnum">−{money(t.discount)}</dd></div>}
            {t.service.greaterThan(0) && <div><dt>Service charge</dt><dd className="tnum">{money(t.service)}</dd></div>}
            {t.tax.greaterThan(0) && <div><dt>Sales tax</dt><dd className="tnum">{money(t.tax)}</dd></div>}
            {t.gratuity.greaterThan(0) && <div><dt>Gratuity</dt><dd className="tnum">{money(t.gratuity)}</dd></div>}
            <div className="grand"><dt>Total</dt><dd className="tnum">{money(t.total)}</dd></div>
            {t.paid.greaterThan(0) && <div><dt>Deposits and payments</dt><dd className="tnum">−{money(t.paid)}</dd></div>}
            <div className="grand"><dt>{t.balance.isNegative() ? 'Overpaid (credit)' : 'Balance due'}</dt><dd className="tnum">{money(t.balance.abs())}</dd></div>
          </dl>
          <p className="muted small">Counts in your sales once sent, on the event date: food {money(t.sales.food)} · bar drinks {money(t.sales.alcohol)} · not sales {money(t.sales.not_sales)}.</p>
        </section>
      </div>

      <fieldset className="equip-card" disabled={readOnly}>
        <legend className="h4">Message to the customer</legend>
        <div className="edit-grid">
          <label className="f wide2"><span>Notes (shown on the invoice)</span><textarea rows={3} maxLength={2000} value={v.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} placeholder="e.g. Thank you for celebrating with us!" /></label>
          <label className="f wide2"><span>Terms (shown on the invoice)</span><textarea rows={3} maxLength={2000} value={v.terms ?? ''} onChange={(e) => set({ terms: e.target.value })} placeholder="e.g. Deposit is non-refundable within 14 days of the event. Final guest count due 3 days before." /></label>
        </div>
      </fieldset>

      {!readOnly && (
        <div className="ev-savebar">
          <button type="button" className="btn" disabled={pending} onClick={() => save()}>{pending ? 'Saving…' : isNew || initial.id === null ? 'Save draft' : 'Save changes'}</button>
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => save('preview')}>Preview</button>
          {dirty && <span className="muted small">Unsaved changes</span>}
          {msg && <p className={msg.ok ? 'notice ok' : 'err-msg'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        </div>
      )}
    </div>
  );
}

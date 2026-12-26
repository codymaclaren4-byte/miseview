'use client';

import { useState, useTransition } from 'react';
import { dismissProblem, dropClaim, markCredited, markSent, markShort, restoreClaim, saveClaimsEmail, startRequest, type Result } from './actions';

function useAct() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (fn: () => Promise<Result>) => start(async () => {
    const r = await fn();
    setMsg(r.ok ? (r.message ? { ok: true, text: r.message } : null) : { ok: false, text: r.error });
  });
  const note = msg && <span className={msg.ok ? 'ok-msg small' : 'err-msg small'} role={msg.ok ? 'status' : 'alert'}> {msg.text}</span>;
  return { pending, run, note };
}

export type ProblemRow = { key: string; kind: string; title: string; detail: string; hint?: string; amount: string; invoiceHref: string; invoiceLabel: string };

/** Found problems with a checkbox each: the chosen ones become one credit request per supplier. */
export function ProblemList({ supplier, rows }: { supplier: string; rows: ProblemRow[] }) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(rows.map((r) => r.key)));
  const { pending, run, note } = useAct();
  // Only rows still on the page count (one marked "not an error" disappears from the list).
  const picked = rows.filter((r) => chosen.has(r.key)).map((r) => r.key);
  const toggle = (k: string) => setChosen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <div className="claim-group">
      <h3 className="h5">{supplier}</h3>
      <ul className="claim-list">{rows.map((r) => (
        <li key={r.key}>
          <label className="claim-check"><input type="checkbox" checked={chosen.has(r.key)} onChange={() => toggle(r.key)} disabled={pending} />
            <span><span className="badge badge-warn">{r.kind}</span> <strong>{r.title}</strong></span></label>
          <span className="claim-amt tnum">{r.amount}</span>
          <p className="muted small">{r.detail}{r.hint && <> <strong>{r.hint}</strong></>} <a className="inline-link" href={r.invoiceHref}>{r.invoiceLabel}</a></p>
          <DismissButton problemKey={r.key} />
        </li>
      ))}</ul>
      <div className="form-actions">
        <button type="button" className="btn" disabled={pending || picked.length === 0} onClick={() => run(() => startRequest(picked))}>
          {pending ? 'Preparing…' : `Write the credit request (${picked.length})`}</button>
        {note}
      </div>
    </div>
  );
}

function DismissButton({ problemKey }: { problemKey: string }) {
  const { pending, run, note } = useAct();
  return <span className="small"><button type="button" className="link-btn" disabled={pending} onClick={() => run(() => dismissProblem(problemKey))}>Not an error</button>{note}</span>;
}

/** The drafted email: copy it, or open it in the email app. The restaurant sends it from its own email. */
export function DraftEmail({ subject, body, to, claimIds, followUp }: { subject: string; body: string; to: string | null; claimIds: string[]; followUp?: boolean }) {
  const [copied, setCopied] = useState(false);
  const { pending, run, note } = useAct();
  const copy = async () => {
    try { await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { setCopied(false); }
  };
  const mailto = `mailto:${to ? encodeURIComponent(to) : ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return (
    <div className="draft-email">
      <p className="small"><strong>Subject:</strong> {subject}</p>
      <textarea className="draft-body" readOnly value={body} rows={Math.min(16, body.split('\n').length + 1)} aria-label="Email text" />
      <div className="form-actions">
        <a className="btn" href={mailto}>Open in my email</a>
        <button type="button" className="btn btn-ghost" onClick={copy}>{copied ? 'Copied' : 'Copy email'}</button>
        {!followUp && <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => run(() => markSent(claimIds))}>{pending ? 'Saving…' : 'I sent it'}</button>}
        {note}
      </div>
    </div>
  );
}

export function ClaimsEmailField({ supplierId, current }: { supplierId: string; current: string | null }) {
  const [v, setV] = useState(current ?? '');
  const { pending, run, note } = useAct();
  return (
    <form className="inline-form small" onSubmit={(e) => { e.preventDefault(); run(() => saveClaimsEmail(supplierId, v)); }}>
      <label>Send credit requests to <input type="email" value={v} onChange={(e) => setV(e.target.value)} placeholder="rep@supplier.com" maxLength={254} /></label>
      <button type="submit" className="btn btn-ghost btn-sm" disabled={pending}>Save</button>{note}
    </form>
  );
}

export function DropButton({ claimId, why, label }: { claimId: string; why: 'removed' | 'gave_up'; label: string }) {
  const { pending, run, note } = useAct();
  return <span className="small"><button type="button" className="link-btn" disabled={pending} onClick={() => run(() => dropClaim(claimId, why))}>{label}</button>{note}</span>;
}

export function RestoreButton({ claimId }: { claimId: string }) {
  const { pending, run, note } = useAct();
  return <span className="small"><button type="button" className="link-btn" disabled={pending} onClick={() => run(() => restoreClaim(claimId))}>Bring back</button>{note}</span>;
}

/** Confirm a credit MiseView found on a later invoice. */
export function ConfirmFoundCredit({ claimId, creditInvoiceId, creditLineId, label }: { claimId: string; creditInvoiceId: string; creditLineId: string | null; label: string }) {
  const { pending, run, note } = useAct();
  return (
    <p className="notice ok small">{label}{' '}
      <button type="button" className="btn btn-sm" disabled={pending} onClick={() => run(() => markCredited({ claimId, creditInvoiceId, creditLineId }))}>{pending ? 'Saving…' : 'Yes, that’s the credit'}</button>{note}
    </p>
  );
}

/** Credit received some other way (refund, statement): type the amount. */
export function CreditReceivedForm({ claimId, amount }: { claimId: string; amount: string }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(amount);
  const { pending, run, note } = useAct();
  if (!open) return <button type="button" className="link-btn small" onClick={() => setOpen(true)}>Credit received</button>;
  return (
    <form className="inline-form small" onSubmit={(e) => { e.preventDefault(); run(() => markCredited({ claimId, amount: v })); }}>
      <label>Amount credited $<input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} size={8} /></label>
      <button type="submit" className="btn btn-sm" disabled={pending}>Save</button>
      <button type="button" className="link-btn" onClick={() => setOpen(false)}>Cancel</button>{note}
    </form>
  );
}

/** On the invoice page: mark a line short or damaged on delivery. */
export function ShortButton({ lineId, unit }: { lineId: string; unit: string | null }) {
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState('1');
  const [kind, setKind] = useState<'short' | 'damaged'>('short');
  const { pending, run, note } = useAct();
  if (!open) return <button type="button" className="link-btn small" onClick={() => setOpen(true)}>Short or damaged?</button>;
  return (
    <form className="inline-form small" onSubmit={(e) => { e.preventDefault(); run(() => markShort({ lineId, quantity: qty, kind })); }}>
      <select value={kind} onChange={(e) => setKind(e.target.value as 'short' | 'damaged')} aria-label="What happened">
        <option value="short">Not delivered</option><option value="damaged">Damaged or unusable</option>
      </select>
      <label>How many{unit ? ` (${unit.toLowerCase()})` : ''} <input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} size={5} /></label>
      <button type="submit" className="btn btn-sm" disabled={pending}>Add to credits</button>
      <button type="button" className="link-btn" onClick={() => setOpen(false)}>Cancel</button>{note}
    </form>
  );
}

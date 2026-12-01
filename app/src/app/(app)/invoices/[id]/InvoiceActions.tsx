'use client';

import { useState, useTransition } from 'react';
import { approveInvoice, deleteInvoice, reopenInvoice, retryInvoice } from '../actions';
import type { InvoiceStatus } from '../status';

export function InvoiceActions({ invoiceId, status, warningCount, canDelete, canReopen }: {
  invoiceId: string; status: InvoiceStatus; warningCount: number; canDelete: boolean; canReopen: boolean;
}) {
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string } | void>) => start(async () => {
    setError(null);
    const r = await fn();
    if (r && !r.ok) setError(r.error ?? 'Something went wrong.');
  });

  const showApprove = status === 'needs_review';
  const showRetry = status === 'failed';
  const showConfirm = status === 'rejected';
  const showDelete = canDelete && status !== 'queued' && status !== 'processing';
  const showReopen = canReopen && status === 'approved';
  if (!showApprove && !showRetry && !showDelete && !showReopen && !showConfirm) return null;

  return (
    <section className="action-bar" aria-label="Invoice actions">
      {showApprove && (
        <div className="approve">
          {warningCount > 0 && (
            <label className="check">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              I’ve checked the {warningCount} flagged item{warningCount === 1 ? '' : 's'} against the original.
            </label>
          )}
          <button type="button" className="btn" disabled={pending || (warningCount > 0 && !ack)}
            onClick={() => run(() => approveInvoice(invoiceId, ack))}>
            {pending ? 'Working…' : 'Approve invoice'}
          </button>
          <p className="fine">Approved prices are used for ingredient costs. Approved invoices can’t be edited.</p>
        </div>
      )}
      {showReopen && (
        <div className="approve">
          <button type="button" className="btn btn-ghost" disabled={pending}
            onClick={() => { if (confirm('Reopen this invoice to correct it? It will stop counting in spending until it’s approved again. The change is recorded in the audit log.')) run(() => reopenInvoice(invoiceId)); }}>
            Reopen to correct
          </button>
          <p className="fine">Owners and managers can reopen approved invoices. Every change is recorded.</p>
        </div>
      )}
      {showConfirm && <button type="button" className="btn" disabled={pending} onClick={() => run(() => retryInvoice(invoiceId, { confirmedInvoice: true }))}>This is an invoice: read it anyway</button>}
      {showRetry && <button type="button" className="btn" disabled={pending} onClick={() => run(() => retryInvoice(invoiceId))}>Try reading again</button>}
      {showDelete && (
        <button type="button" className="btn btn-ghost danger" disabled={pending}
          onClick={() => { if (confirm('Delete this invoice and its files? This can’t be undone.')) run(() => deleteInvoice(invoiceId)); }}>
          Delete invoice
        </button>
      )}
      {error && <p className="form-status err" role="alert">{error}</p>}
    </section>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { approveInvoice, deleteInvoice, retryInvoice } from '../actions';
import type { InvoiceStatus } from '../status';

export function InvoiceActions({ invoiceId, status, warningCount, canDelete }: {
  invoiceId: string; status: InvoiceStatus; warningCount: number; canDelete: boolean;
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
  const showDelete = canDelete && status !== 'queued' && status !== 'processing';
  if (!showApprove && !showRetry && !showDelete) return null;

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

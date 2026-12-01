import type { Database } from '@/lib/supabase/database.types';

export type InvoiceStatus = Database['public']['Enums']['invoice_status'];

const LABELS: Record<InvoiceStatus, { text: string; tone: 'neutral' | 'info' | 'warn' | 'ok' | 'bad' }> = {
  uploading: { text: 'Upload didn’t finish', tone: 'warn' },
  queued: { text: 'Waiting to read', tone: 'info' },
  processing: { text: 'Reading…', tone: 'info' },
  needs_review: { text: 'Needs review', tone: 'warn' },
  approved: { text: 'Approved', tone: 'ok' },
  failed: { text: 'Couldn’t read', tone: 'bad' },
  rejected: { text: 'Not an invoice', tone: 'bad' },
};

export function StatusBadge({ status }: { status: InvoiceStatus }) {
  const s = LABELS[status];
  return <span className={`badge badge-${s.tone}`}>{s.text}</span>;
}

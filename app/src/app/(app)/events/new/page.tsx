import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { localToday } from '@/lib/pnl/freeze';
import { addDays } from '@/core/costing';
import { EventEditor } from '../EventEditor';

export const metadata: Metadata = { title: 'New event invoice' };

export default async function NewEventPage() {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') redirect('/');
  const supabase = await createClient();
  const [{ data: org }, { data: settings }, { data: locations }] = await Promise.all([
    supabase.from('organizations').select('timezone, currency').eq('id', ws.org.id).single(),
    supabase.from('event_invoice_settings').select('default_terms_days').eq('org_id', ws.org.id).maybeSingle(),
    supabase.from('locations').select('id, name').eq('org_id', ws.org.id).eq('active', true).order('name'),
  ]);
  const today = localToday(org?.timezone);
  if (!locations?.length) {
    return <div className="page"><p className="notice">Add a location first. <Link className="inline-link" href="/locations">Locations</Link></p></div>;
  }
  return (
    <div className="page wide">
      <header className="page-head row">
        <div>
          <p className="eyebrow"><Link href="/events">Event invoices</Link></p>
          <h1 className="h3">New event invoice</h1>
          <p className="muted small">Saved as a draft. Drafts don’t count in your sales until you mark them sent.</p>
        </div>
      </header>
      <EventEditor isNew readOnly={false} paid="0" currency={org?.currency ?? 'USD'} locations={locations}
        initial={{
          id: null, invoiceNumber: '', locationId: locations[0].id, customerName: '', customerCompany: '', customerEmail: '', customerPhone: '', billingAddress: '',
          eventName: '', eventDate: '', guestCount: '', issueDate: today, dueDate: addDays(today, settings?.default_terms_days ?? 14),
          discountKind: 'amount', discountValue: '', servicePct: '', serviceTaxable: false, taxPct: '', gratuityKind: 'amount', gratuityValue: '', notes: '', terms: '',
          lines: [{ description: '', quantity: '1', unitPrice: '', perPerson: false, category: 'food', taxable: true }],
        }} />
    </div>
  );
}

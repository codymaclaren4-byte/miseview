import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { Uploader } from './Uploader';

export const metadata: Metadata = { title: 'Upload invoice' };

export default async function NewInvoicePage() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/invoices');
  const supabase = await createClient();
  const { data: locations } = await supabase.from('locations').select('id, name').eq('org_id', ws.org.id).eq('active', true).order('name');
  return (
    <div className="page narrow">
      <header className="page-head">
        <p className="eyebrow">Purchasing</p>
        <h1 className="h3">Upload an invoice</h1>
        <p className="muted">Photos (JPEG, PNG, WebP) or a PDF, up to 10 MB each. For a multi-page invoice, add every page in order. Files are stored privately and only people in {ws.org.name} with purchasing access can see them.</p>
      </header>
      <Uploader locations={locations ?? []} />
    </div>
  );
}

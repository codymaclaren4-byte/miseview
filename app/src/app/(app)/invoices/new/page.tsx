import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { Uploader } from './Uploader';

export const metadata: Metadata = { title: 'Upload invoices' };

export default async function NewInvoicePage() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/invoices');
  const supabase = await createClient();
  const { data: locations } = await supabase.from('locations').select('id, name').eq('org_id', ws.org.id).eq('active', true).order('name');
  return (
    <div className="page narrow">
      <header className="page-head">
        <p className="eyebrow">Purchasing</p>
        <h1 className="h3">Upload invoices</h1>
        <p className="muted">Photos (JPEG, PNG, WebP) or PDFs, up to 10 MB each. Upload one invoice or a whole stack at once. Files are stored privately; only people in {ws.org.name} with purchasing access can see them.</p>
      </header>
      <Uploader locations={locations ?? []} />
    </div>
  );
}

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
        <h1 className="h3">Upload invoices &amp; receipts</h1>
        <p className="muted">Supplier invoices or store receipts (restaurant supply store, warehouse club, grocery). Photos (JPEG, PNG, WebP) or PDFs, up to 10 MB each. Upload one or a whole stack at once. Non-food items like pots, pans and cleaning supplies are flagged and kept out of your food cost. Files are stored privately; only people in {ws.org.name} with purchasing access can see them.</p>
      </header>
      <Uploader locations={locations ?? []} />
    </div>
  );
}

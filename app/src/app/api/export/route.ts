import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { fetchAll } from '@/lib/supabase/paging';
import { toCsv, zip } from '@/lib/export/zip';

// Everything a restaurant has entered, as spreadsheet (CSV) files in one ZIP. Owners and managers only.
// Read with the person's own access (row-level security), so it can only ever contain their restaurant's data.
export const dynamic = 'force-dynamic';

const TABLES: [table: string, order: string][] = [
  ['locations', 'id'], ['suppliers', 'id'], ['ingredients', 'id'], ['supplier_items', 'id'],
  ['invoices', 'id'], ['invoice_lines', 'id'], ['recipes', 'id'], ['recipe_lines', 'id'],
  ['menu_items', 'id'], ['menu_item_aliases', 'id'], ['ingredient_addons', 'id'],
  ['sales_imports', 'id'], ['sales_lines', 'id'], ['sales_item_settings', 'item_key'], ['inventory_counts', 'id'],
  ['ongoing_usage', 'id'], ['equipment', 'id'], ['equipment_menu_items', 'id'], ['oil_changes', 'id'], ['pnl_weeks', 'id'], ['stock_out', 'id'], ['weekly_recaps', 'week_start'],
  ['event_invoices', 'id'], ['event_invoice_lines', 'id'], ['event_invoice_payments', 'id'], ['event_invoice_settings', 'org_id'],
];

export async function GET() {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') return NextResponse.json({ error: 'Only owners and managers can export data.' }, { status: 403 });
  const supabase = await createClient();
  // A few tables at a time (faster than one by one, without flooding the database).
  const exportTable = async ([table, order]: [string, string]): Promise<{ name: string; data: Buffer }> => {
    try {
      const rows = await fetchAll((a, b) => (supabase.from(table as never) as never as { select: (s: string) => { eq: (c: string, v: string) => { order: (o: string) => { range: (a: number, b: number) => never } } } })
        .select('*').eq('org_id', ws.org.id).order(order).range(a, b)) as Record<string, unknown>[];
      return { name: `${table}.csv`, data: Buffer.from(toCsv(rows), 'utf8') };
    } catch (e) {
      console.error('export table failed', table, e instanceof Error ? e.message : '');
      return { name: `${table}.csv`, data: Buffer.from('Could not export this table. Please contact support@miseview.com.\r\n') };
    }
  };
  const files: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < TABLES.length; i += 5) files.push(...await Promise.all(TABLES.slice(i, i + 5).map(exportTable)));
  files.push({ name: 'README.txt', data: Buffer.from(`MiseView export for ${ws.org.name}, ${new Date().toISOString().slice(0, 10)}.\r\nEach file is one kind of record (open in Excel or Google Sheets). Columns ending in _id link records together.\r\nInvoice and recipe photos/PDFs are not included; download them from each invoice.\r\n`) });
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(new Uint8Array(zip(files)), {
    headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="miseview-export-${day}.zip"`, 'Cache-Control': 'no-store' },
  });
}

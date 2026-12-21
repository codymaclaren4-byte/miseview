import { NextResponse, type NextRequest } from 'next/server';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { localToday } from '@/lib/pnl/freeze';
import { toCsv } from '@/lib/export/zip';
import { listInvoices, parseFilter, STATUS_LABEL } from '@/lib/events/list';

// The event invoice list as a spreadsheet (same filter and search as the page). Owners and managers only; read with
// the person's own access, so it only ever holds their restaurant's invoices.
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') return NextResponse.json({ error: 'Only owners and managers can download event invoices.' }, { status: 403 });
  const supabase = await createClient();
  const { data: org } = await supabase.from('organizations').select('timezone').eq('id', ws.org.id).single();
  const sp = req.nextUrl.searchParams;
  const rows = await listInvoices(supabase, ws.org.id, localToday(org?.timezone), parseFilter(sp.get('status') ?? undefined), (sp.get('q') ?? '').slice(0, 100));
  const m = (d: { toFixed: (n: number) => string }) => d.toFixed(2);
  const csv = toCsv(rows.map((r) => ({
    'Invoice number': r.number, Status: STATUS_LABEL[r.shown].label, Customer: r.customer, Company: r.company, Email: r.email, Phone: r.phone,
    Event: r.event, 'Event date': r.eventDate, Location: r.location, Guests: r.guests, 'Issue date': r.issueDate, 'Due date': r.dueDate,
    Subtotal: m(r.subtotal), Discount: m(r.discount), 'Service charge': m(r.service), 'Sales tax': m(r.tax), Gratuity: m(r.gratuity), Total: m(r.total),
    Paid: m(r.paid), 'Balance due': m(r.balance), 'Food sales': m(r.sales.food), 'Bar drink sales': m(r.sales.alcohol), 'Not sales': m(r.sales.not_sales),
  }))) || 'No event invoices\r\n';
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="event-invoices-${day}.csv"`, 'Cache-Control': 'no-store' },
  });
}

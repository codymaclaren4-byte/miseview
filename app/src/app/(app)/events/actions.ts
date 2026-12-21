'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace';
import { reportError } from '@/lib/errors/report';
import { localToday } from '@/lib/pnl/freeze';
import { addDays } from '@/core/costing';
import { formatDate } from '@/core/format';
import { Decimal } from '@/core/decimal';
import { dbNum } from '@/lib/supabase/numeric';
import { eventTotals, parseInput, statusAfterPayments, PAYMENT_METHODS, type EventCategory } from '@/core/events';
import { frozenWeeksFor, loadInvoice, status } from '@/lib/events/invoice';

type Fail = { ok: false; error: string };
type Done = { ok: true; notice?: string };
const fail = (error: string): Fail => ({ ok: false, error });

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const opt = (max: number) => z.string().trim().max(max).optional().default('');
const Line = z.object({
  description: z.string().trim().min(1, 'Every line needs a description.').max(300, 'A line description is too long (300 characters at most).'),
  quantity: z.string().trim().max(20),
  unitPrice: z.string().trim().max(20),
  perPerson: z.boolean(),
  category: z.enum(['food', 'alcohol', 'not_sales']),
  taxable: z.boolean(),
});
const Invoice = z.object({
  id: z.uuid().nullable(),
  invoiceNumber: z.string().trim().max(40, 'The invoice number is too long.'),
  locationId: z.uuid('Choose a location.'),
  customerName: z.string().trim().min(1, 'Enter the customer’s name.').max(120),
  customerCompany: opt(120),
  customerEmail: z.union([z.literal(''), z.email('Check the customer’s email address.').max(254)]).optional().default(''),
  customerPhone: opt(40),
  billingAddress: opt(400),
  eventName: z.string().trim().min(1, 'Name the event, e.g. “Rehearsal dinner”.').max(160),
  eventDate: date.or(z.literal('')).refine((v) => v !== '', 'Choose the event date.'),
  guestCount: z.string().trim().max(7),
  issueDate: date,
  dueDate: date,
  discountKind: z.enum(['amount', 'percent']),
  discountValue: opt(20),
  servicePct: opt(20),
  serviceTaxable: z.boolean(),
  taxPct: opt(20),
  gratuityKind: z.enum(['amount', 'percent']),
  gratuityValue: opt(20),
  notes: opt(2000),
  terms: opt(2000),
  lines: z.array(Line).max(200, 'An invoice can have at most 200 lines.'),
});
export type InvoiceInput = z.input<typeof Invoice>;

async function managerContext() {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') return null;
  return { ws, supabase: await createClient() };
}
const NOT_ALLOWED = fail('Only owners and managers can manage event invoices.');

function refresh(id?: string) {
  for (const p of ['/events', '/sales', '/pnl', '/spending', '/']) revalidatePath(p);
  if (id) { revalidatePath(`/events/${id}`); revalidatePath(`/events/${id}/print`); }
}

/** Writes (or takes out) the invoice's sales, then says if that touched a finished, frozen P&L week. */
async function postSales(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, id: string, dates: string[]): Promise<string | undefined> {
  const { error } = await supabase.rpc('post_event_sales', { p_invoice: id });
  if (error) {
    await reportError('action', 'events/post-sales', error);
    return 'Saved, but its sales couldn’t be updated. Save again in a moment so your P&L stays right.';
  }
  const frozen = await frozenWeeksFor(supabase, orgId, dates);
  if (!frozen.length) return undefined;
  const weeks = frozen.map((w) => formatDate(w)).join(' and ');
  return `The week of ${weeks} is already finished in the Weekly P&L, so it isn’t changed automatically. It now shows “new data”: open that week and choose Recalculate to include this.`;
}

/** Save an invoice (new or existing). Totals come from the decimal engine; the browser's numbers are never used. */
export async function saveInvoice(input: InvoiceInput): Promise<(Done & { id: string }) | Fail> {
  const p = Invoice.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? 'Check the values.');
  const v = p.data;
  const ctx = await managerContext();
  if (!ctx) return NOT_ALLOWED;
  const { ws, supabase } = ctx;

  if (v.dueDate < v.issueDate) return fail('The due date can’t be before the issue date.');
  let guests: number | null = null;
  if (v.guestCount) {
    if (!/^\d{1,6}$/.test(v.guestCount)) return fail('Enter the guest count as a whole number.');
    guests = Number(v.guestCount);
  }
  const num = (raw: string, kind: 'money' | 'percent' | 'quantity', label: string) => {
    const r = parseInput(raw, kind);
    if (r && 'error' in r) throw new Error(`${label}: ${r.error}`);
    return r;
  };
  let lines: { description: string; quantity: Decimal; unitPrice: Decimal; perPerson: boolean; category: EventCategory; taxable: boolean }[];
  let discount, service, tax, gratuity;
  try {
    lines = v.lines.map((l, i) => {
      if (l.perPerson && guests === null) throw new Error(`Line ${i + 1} is priced per person: enter the guest count first.`);
      const quantity = l.perPerson ? new Decimal(guests!) : num(l.quantity, 'quantity', `Line ${i + 1} quantity`) ?? new Decimal(1);
      const unitPrice = num(l.unitPrice, 'money', `Line ${i + 1} price`);
      if (!unitPrice) throw new Error(`Line ${i + 1}: enter a price (0 is fine for something included).`);
      return { description: l.description, quantity, unitPrice, perPerson: l.perPerson, category: l.category, taxable: l.taxable };
    });
    discount = num(v.discountValue, v.discountKind === 'percent' ? 'percent' : 'money', 'Discount');
    service = num(v.servicePct, 'percent', 'Service charge');
    tax = num(v.taxPct, 'percent', 'Sales tax');
    gratuity = num(v.gratuityValue, v.gratuityKind === 'percent' ? 'percent' : 'money', 'Gratuity');
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Check the values.');
  }

  const { data: loc } = await supabase.from('locations').select('id, active').eq('id', v.locationId).eq('org_id', ws.org.id).maybeSingle();
  if (!loc) return fail('Choose one of your locations.');

  const existing = v.id ? await loadInvoice(supabase, ws.org.id, v.id) : null;
  if (v.id && !existing) return fail('That invoice wasn’t found. Refresh the page and try again.');
  if (existing && status(existing.invoice) === 'void') return fail('This invoice is void and can’t be changed. Duplicate it to start a new one.');
  if (!existing && !loc.active) return fail('Choose an open location.');

  const t = eventTotals({
    lines, discount: discount ? { kind: v.discountKind, value: discount } : null,
    servicePct: service, serviceTaxable: v.serviceTaxable, taxPct: tax,
    gratuity: gratuity ? { kind: v.gratuityKind, value: gratuity } : null,
    payments: (existing?.payments ?? []).map((x) => new Decimal(String(x.amount))),
  });

  // Invoice number: the next free one unless the person typed their own.
  let invoiceNumber = v.invoiceNumber;
  if (!existing && !invoiceNumber) {
    const { data: n, error } = await supabase.rpc('next_event_invoice_number', { p_org: ws.org.id });
    if (error || !n) { await reportError('action', 'events/number', error); return fail('Couldn’t get the next invoice number. Please try again.'); }
    invoiceNumber = n;
  }
  if (!invoiceNumber) return fail('Enter an invoice number.');

  const prev = existing ? status(existing.invoice) : 'draft';
  const nextStatus = statusAfterPayments(prev, t.total, t.paid);
  const fields = {
    location_id: v.locationId, invoice_number: invoiceNumber,
    customer_name: v.customerName, customer_company: v.customerCompany || null, customer_email: v.customerEmail || null,
    customer_phone: v.customerPhone || null, billing_address: v.billingAddress || null,
    event_name: v.eventName, event_date: v.eventDate, guest_count: guests, issue_date: v.issueDate, due_date: v.dueDate,
    discount_kind: discount ? v.discountKind : null, discount_value: discount ? dbNum(discount, 3) : null,
    service_pct: dbNum(service, 3), service_taxable: v.serviceTaxable, tax_pct: dbNum(tax, 3),
    gratuity_kind: gratuity ? v.gratuityKind : null, gratuity_value: gratuity ? dbNum(gratuity, 3) : null,
    notes: v.notes || null, terms: v.terms || null,
    subtotal: dbNum(t.subtotal, 2)!, discount_amount: dbNum(t.discount, 2)!, service_amount: dbNum(t.service, 2)!,
    tax_amount: dbNum(t.tax, 2)!, gratuity_amount: dbNum(t.gratuity, 2)!, total: dbNum(t.total, 2)!,
    status: nextStatus, ...(nextStatus === 'paid' && prev !== 'paid' ? { paid_at: new Date().toISOString() } : {}),
  };

  let id = v.id;
  if (existing) {
    const { error } = await supabase.from('event_invoices').update(fields).eq('id', existing.invoice.id).eq('org_id', ws.org.id);
    if (error) return saveError(error);
  } else {
    const { data, error } = await supabase.from('event_invoices').insert({ ...fields, org_id: ws.org.id, created_by: ws.user.id }).select('id').single();
    if (error || !data) return saveError(error);
    id = data.id;
  }
  const rows = lines.map((l, i) => ({
    position: i, description: l.description, quantity: l.quantity.toFixed(3), unit_price: l.unitPrice.toFixed(2), per_person: l.perPerson,
    category: l.category, taxable: l.taxable, amount: t.lines[i].amount.toFixed(2), net_amount: t.lines[i].net.toFixed(2),
  }));
  const { error: lineErr } = await supabase.rpc('save_event_invoice_lines', { p_invoice: id!, p_lines: rows });
  if (lineErr) {
    await reportError('action', 'events/lines', lineErr);
    return fail(existing ? 'Couldn’t save the lines; the invoice still has its previous lines. Please try again.' : 'The invoice was created but its lines couldn’t be saved. Open it and save again.');
  }
  let notice: string | undefined;
  if (nextStatus === 'sent' || nextStatus === 'paid' || existing?.invoice.status === 'sent' || existing?.invoice.status === 'paid') {
    notice = await postSales(supabase, ws.org.id, id!, [v.eventDate, existing?.invoice.event_date ?? '']);
  }
  refresh(id!);
  return { ok: true, id: id!, notice };
}

async function saveError(error: { code?: string } | null): Promise<Fail> {
  if (error?.code === '23505') return fail('Another event invoice already has that number. Use a different number.');
  await reportError('action', 'events/save', error);
  return fail('Couldn’t save the invoice. Please try again.');
}

const Id = z.uuid();

/** Mark as sent: the invoice is issued and its sales count on the event date. */
export async function markSent(id: string): Promise<Done | Fail> {
  if (!Id.safeParse(id).success) return fail('Something went wrong. Refresh and try again.');
  const ctx = await managerContext();
  if (!ctx) return NOT_ALLOWED;
  const { ws, supabase } = ctx;
  const inv = await loadInvoice(supabase, ws.org.id, id);
  if (!inv) return fail('That invoice wasn’t found.');
  if (inv.invoice.status !== 'draft') return fail('This invoice was already sent.');
  if (!inv.lines.length) return fail('Add at least one line before sending.');
  const next = statusAfterPayments('sent', inv.totals.total, inv.totals.paid);
  const { error } = await supabase.from('event_invoices').update({
    status: next, sent_at: new Date().toISOString(), ...(next === 'paid' ? { paid_at: new Date().toISOString() } : {}),
  }).eq('id', id).eq('org_id', ws.org.id).eq('status', 'draft');
  if (error) { await reportError('action', 'events/sent', error); return fail('Couldn’t update the invoice. Please try again.'); }
  const notice = await postSales(supabase, ws.org.id, id, [inv.invoice.event_date]);
  refresh(id);
  return { ok: true, notice };
}

const Payment = z.object({
  amount: z.string().trim().max(20),
  paidOn: date,
  method: z.enum(Object.keys(PAYMENT_METHODS) as [keyof typeof PAYMENT_METHODS]),
  kind: z.enum(['deposit', 'payment']),
  reference: opt(120),
});
export type PaymentInput = z.input<typeof Payment>;

/** Record a deposit or payment received (cash, check, card on your own terminal, transfer). Partial payments are fine. */
export async function recordPayment(id: string, input: PaymentInput & { payBalance?: boolean }): Promise<Done | Fail> {
  const p = Payment.safeParse(input);
  if (!Id.safeParse(id).success || !p.success) return fail(p.success ? 'Something went wrong. Refresh and try again.' : 'Choose a date and a payment method.');
  const ctx = await managerContext();
  if (!ctx) return NOT_ALLOWED;
  const { ws, supabase } = ctx;
  const inv = await loadInvoice(supabase, ws.org.id, id);
  if (!inv) return fail('That invoice wasn’t found.');
  if (inv.invoice.status === 'void') return fail('This invoice is void.');
  const { data: org } = await supabase.from('organizations').select('timezone').eq('id', ws.org.id).single();
  const today = localToday(org?.timezone);
  if (p.data.paidOn > addDays(today, 1) || p.data.paidOn < addDays(today, -3650)) return fail('Choose the date the payment was received (not in the future).');

  let amount: Decimal;
  if (input.payBalance) {
    if (!inv.totals.balance.greaterThan(0)) return fail('Nothing is left to pay on this invoice.');
    amount = inv.totals.balance;
  } else {
    const a = parseInput(p.data.amount, 'money');
    if (!a || 'error' in a || !a.greaterThan(0)) return fail(a && 'error' in a ? a.error : 'Enter the amount received.');
    amount = a;
  }
  const { error } = await supabase.from('event_invoice_payments').insert({
    org_id: ws.org.id, invoice_id: id, kind: p.data.kind, paid_on: p.data.paidOn, amount: dbNum(amount, 2)!, method: p.data.method,
    reference: p.data.reference || null, created_by: ws.user.id,
  });
  if (error) { await reportError('action', 'events/payment', error); return fail('Couldn’t record the payment. Please try again.'); }

  // Marking paid issues a draft too (it was clearly billed); otherwise payments only move sent <-> paid.
  const prev = status(inv.invoice);
  const paid = inv.totals.paid.plus(amount);
  const next = input.payBalance && prev === 'draft' ? 'paid' : statusAfterPayments(prev, inv.totals.total, paid);
  let notice: string | undefined;
  if (next !== prev) {
    const now = new Date().toISOString();
    await supabase.from('event_invoices').update({ status: next, ...(next === 'paid' ? { paid_at: now } : {}), ...(prev === 'draft' ? { sent_at: now } : {}) }).eq('id', id).eq('org_id', ws.org.id);
    if (prev === 'draft') notice = await postSales(supabase, ws.org.id, id, [inv.invoice.event_date]);
  }
  refresh(id);
  return { ok: true, notice };
}

/** Remove a payment entered by mistake (kept in history, no longer counted). */
export async function removePayment(invoiceId: string, paymentId: string): Promise<Done | Fail> {
  if (!Id.safeParse(invoiceId).success || !Id.safeParse(paymentId).success) return fail('Something went wrong. Refresh and try again.');
  const ctx = await managerContext();
  if (!ctx) return NOT_ALLOWED;
  const { ws, supabase } = ctx;
  const inv = await loadInvoice(supabase, ws.org.id, invoiceId);
  if (!inv) return fail('That invoice wasn’t found.');
  if (inv.invoice.status === 'void') return fail('This invoice is void.');
  const pay = inv.payments.find((x) => x.id === paymentId);
  if (!pay) return fail('That payment wasn’t found.');
  const { error } = await supabase.from('event_invoice_payments').update({ removed_at: new Date().toISOString() }).eq('id', paymentId).eq('org_id', ws.org.id);
  if (error) { await reportError('action', 'events/payment-remove', error); return fail('Couldn’t remove the payment. Please try again.'); }
  const next = statusAfterPayments(status(inv.invoice), inv.totals.total, inv.totals.paid.minus(String(pay.amount)));
  if (next !== inv.invoice.status) await supabase.from('event_invoices').update({ status: next, paid_at: next === 'paid' ? inv.invoice.paid_at : null }).eq('id', invoiceId).eq('org_id', ws.org.id);
  refresh(invoiceId);
  return { ok: true };
}

/** Void: the invoice stays on file (never deleted), can't be changed again, and no longer counts in sales. */
export async function voidInvoice(id: string, reason: string): Promise<Done | Fail> {
  const r = z.string().trim().min(3, 'Say why it’s void, e.g. “Event cancelled”.').max(300).safeParse(reason);
  if (!Id.safeParse(id).success) return fail('Something went wrong. Refresh and try again.');
  if (!r.success) return fail(r.error.issues[0]?.message ?? 'Say why it’s void.');
  const ctx = await managerContext();
  if (!ctx) return NOT_ALLOWED;
  const { ws, supabase } = ctx;
  const inv = await loadInvoice(supabase, ws.org.id, id);
  if (!inv) return fail('That invoice wasn’t found.');
  if (inv.invoice.status === 'void') return fail('This invoice is already void.');
  const { error } = await supabase.from('event_invoices').update({ status: 'void', voided_at: new Date().toISOString(), void_reason: r.data }).eq('id', id).eq('org_id', ws.org.id);
  if (error) { await reportError('action', 'events/void', error); return fail('Couldn’t void the invoice. Please try again.'); }
  const wasCounted = inv.invoice.status === 'sent' || inv.invoice.status === 'paid';
  const notice = wasCounted ? await postSales(supabase, ws.org.id, id, [inv.invoice.event_date]) : undefined;
  refresh(id);
  const money = inv.totals.paid.greaterThan(0) ? ' Payments already received stay on record; refund the customer outside MiseView if needed.' : '';
  return { ok: true, notice: [notice, money.trim()].filter(Boolean).join(' ') || undefined };
}

/** Delete a draft that was never sent (kept in history, hidden everywhere). */
export async function deleteDraft(id: string): Promise<Done | Fail> {
  if (!Id.safeParse(id).success) return fail('Something went wrong. Refresh and try again.');
  const ctx = await managerContext();
  if (!ctx) return NOT_ALLOWED;
  const { ws, supabase } = ctx;
  const inv = await loadInvoice(supabase, ws.org.id, id);
  if (!inv) return fail('That invoice wasn’t found.');
  if (inv.invoice.status !== 'draft') return fail('Only drafts can be deleted. Void a sent invoice instead.');
  if (inv.payments.length) return fail('This draft has a deposit recorded. Remove the deposit first, or void the invoice instead.');
  const { error } = await supabase.from('event_invoices').update({ deleted_at: new Date().toISOString() }).eq('id', id).eq('org_id', ws.org.id).eq('status', 'draft');
  if (error) { await reportError('action', 'events/delete', error); return fail('Couldn’t delete the draft. Please try again.'); }
  refresh();
  return { ok: true };
}

/** Copy an invoice (customer, event details, lines and charges) into a new draft with the next number. */
export async function duplicateInvoice(id: string): Promise<(Done & { id: string }) | Fail> {
  if (!Id.safeParse(id).success) return fail('Something went wrong. Refresh and try again.');
  const ctx = await managerContext();
  if (!ctx) return NOT_ALLOWED;
  const { ws, supabase } = ctx;
  const inv = await loadInvoice(supabase, ws.org.id, id);
  if (!inv) return fail('That invoice wasn’t found.');
  const [{ data: n }, { data: org }, { data: settings }, { data: loc }] = await Promise.all([
    supabase.rpc('next_event_invoice_number', { p_org: ws.org.id }),
    supabase.from('organizations').select('timezone').eq('id', ws.org.id).single(),
    supabase.from('event_invoice_settings').select('default_terms_days').eq('org_id', ws.org.id).maybeSingle(),
    supabase.from('locations').select('id').eq('org_id', ws.org.id).eq('id', inv.invoice.location_id).eq('active', true).maybeSingle(),
  ]);
  if (!n) return fail('Couldn’t get the next invoice number. Please try again.');
  let locationId = loc?.id;
  if (!locationId) locationId = (await supabase.from('locations').select('id').eq('org_id', ws.org.id).eq('active', true).order('name').limit(1).maybeSingle()).data?.id;
  if (!locationId) return fail('Add an open location first.');
  const today = localToday(org?.timezone);
  const i = inv.invoice;
  const { data, error } = await supabase.from('event_invoices').insert({
    org_id: ws.org.id, location_id: locationId, invoice_number: n, status: 'draft',
    customer_name: i.customer_name, customer_company: i.customer_company, customer_email: i.customer_email, customer_phone: i.customer_phone,
    billing_address: i.billing_address, event_name: i.event_name, event_date: i.event_date < today ? today : i.event_date, guest_count: i.guest_count,
    issue_date: today, due_date: addDays(today, settings?.default_terms_days ?? 14),
    discount_kind: i.discount_kind, discount_value: i.discount_value, service_pct: i.service_pct, service_taxable: i.service_taxable,
    tax_pct: i.tax_pct, gratuity_kind: i.gratuity_kind, gratuity_value: i.gratuity_value, notes: i.notes, terms: i.terms,
    subtotal: i.subtotal, discount_amount: i.discount_amount, service_amount: i.service_amount, tax_amount: i.tax_amount,
    gratuity_amount: i.gratuity_amount, total: i.total, created_by: ws.user.id,
  }).select('id').single();
  if (error || !data) return saveError(error);
  const rows = inv.lines.map((l) => ({ position: l.position, description: l.description, quantity: String(l.quantity), unit_price: String(l.unit_price), per_person: l.per_person, category: l.category, taxable: l.taxable, amount: String(l.amount), net_amount: String(l.net_amount) }));
  const { error: lineErr } = await supabase.rpc('save_event_invoice_lines', { p_invoice: data.id, p_lines: rows });
  if (lineErr) { await reportError('action', 'events/duplicate-lines', lineErr); return fail('The copy was created without its lines. Open it and add them.'); }
  refresh();
  return { ok: true, id: data.id };
}

const Settings = z.object({
  prefix: z.string().trim().max(12).regex(/^[A-Za-z0-9 ._/#-]*$/, 'Use letters, numbers, spaces and - . _ / # only.'),
  contact: opt(200),
  paymentNote: opt(1000),
  defaultTermsDays: z.coerce.number().int().min(0).max(365),
});
export type SettingsInput = z.input<typeof Settings>;

export async function saveSettings(input: SettingsInput): Promise<Done | Fail> {
  const p = Settings.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? 'Check the values.');
  const ctx = await managerContext();
  if (!ctx) return NOT_ALLOWED;
  const { ws, supabase } = ctx;
  const row = { prefix: p.data.prefix, contact: p.data.contact || null, payment_note: p.data.paymentNote || null, default_terms_days: p.data.defaultTermsDays };
  // Update first; the first time, insert (the counter itself is only ever moved by next_event_invoice_number).
  const upd = await supabase.from('event_invoice_settings').update(row).eq('org_id', ws.org.id).select('org_id');
  const error = upd.error ?? (upd.data?.length ? null : (await supabase.from('event_invoice_settings').insert({ org_id: ws.org.id, ...row })).error);
  if (error) { await reportError('action', 'events/settings', error); return fail('Couldn’t save the settings. Please try again.'); }
  revalidatePath('/events');
  return { ok: true };
}

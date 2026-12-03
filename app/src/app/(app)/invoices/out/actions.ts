'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace';
import { localToday } from '@/lib/pnl/freeze';
import { reportError } from '@/lib/errors/report';
import { addDays, conversionIssue, ISSUE_TEXT, toIngredientBase } from '@/core/costing';
import { Decimal, parseAmount } from '@/core/decimal';
import { normalizeAmount } from '@/core/quantity';
import { basePerPack, packLabel, STOCK_OUT_REASONS } from '@/core/stockout';
import type { Dimension } from '@/core/units';

type Result = { ok: true; added: number } | { ok: false; error: string };

const UNITS = ['pack', 'g', 'kg', 'oz', 'lb', 'ml', 'l', 'fl oz', 'cup', 'pt', 'qt', 'gal', 'ea', 'dozen'] as const;
const money = z.string().trim().max(20).optional().default('');
const Input = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.'),
  locationId: z.uuid('Choose a location.'),
  ingredientId: z.uuid('Choose what went out.'),
  quantity: z.string().trim().min(1, 'Enter how much.').max(20),
  unit: z.enum(UNITS),
  reason: z.enum(Object.keys(STOCK_OUT_REASONS) as [keyof typeof STOCK_OUT_REASONS]),
  note: z.string().trim().max(200).optional().default(''),
  received: money,
  value: money,
  weeks: z.coerce.number().int().min(1).max(12),
});
export type StockOutInput = z.input<typeof Input>;

const parseMoney = (s: string, label: string): Decimal | null | { error: string } => {
  if (!s) return null;
  const d = parseAmount(s.replace(/^\$/, '').replace(/,/g, ''));
  if (!d || d.isNegative() || d.greaterThanOrEqualTo('1e9')) return { error: `${label}: enter an amount in dollars, e.g. 85.50.` };
  return d.toDecimalPlaces(2);
};

/**
 * Record stock that went out (sold to another business, moved to another kitchen), once or every week for up to 12
 * weeks. The amount is stored in the ingredient's base unit; its value is worked out from the invoice price on each
 * entry's date wherever it's shown (stock_out_valued), so it always matches what was paid. Owners, managers and chefs.
 */
export async function addStockOut(input: StockOutInput): Promise<Result> {
  const p = Input.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the values.' };
  const v = p.data;
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') return { ok: false, error: 'Only owners, managers and chefs can record this.' };
  const supabase = await createClient();

  const { data: org } = await supabase.from('organizations').select('timezone').eq('id', ws.org.id).single();
  const today = localToday(org?.timezone);
  if (v.date < addDays(today, -730) || v.date > addDays(today, 7)) return { ok: false, error: 'Choose a date within the last two years (or up to a week ahead).' };
  const qtyText = normalizeAmount(v.quantity);
  if (!qtyText) return { ok: false, error: 'Enter how much went out, e.g. 2 or 1 1/2.' };
  const qty = new Decimal(qtyText);
  const received = parseMoney(v.received, 'What they paid');
  if (received && 'error' in received) return { ok: false, error: received.error };
  const entered = parseMoney(v.value, 'What it cost you');
  if (entered && 'error' in entered) return { ok: false, error: entered.error };

  const [{ data: ing }, { data: loc }] = await Promise.all([
    supabase.from('ingredients').select('id, name, dimension, density_g_per_ml, each_weight_g').eq('id', v.ingredientId).eq('org_id', ws.org.id).maybeSingle(),
    supabase.from('locations').select('id, active').eq('id', v.locationId).eq('org_id', ws.org.id).maybeSingle(),
  ]);
  if (!ing) return { ok: false, error: 'That item wasn’t found. Refresh the page and try again.' };
  if (!loc?.active) return { ok: false, error: 'Choose an open location.' };

  // The price in effect on the (first) date: the latest approved purchase on or before it.
  const asOf = v.date < today ? v.date : today;
  const { data: price } = await supabase.rpc('ingredient_prices_as_of', { p_org: ws.org.id, p_date: asOf }).eq('ingredient_id', ing.id).maybeSingle();
  if (entered && price) return { ok: false, error: `${ing.name} already has a price from your invoices, so leave “What it cost you” empty: MiseView uses what you paid.` };

  let base: Decimal, packText: string | null = null;
  if (v.unit === 'pack') {
    if (!price) return { ok: false, error: `There’s no approved invoice for ${ing.name} yet, so MiseView doesn’t know what a pack holds. Enter the amount by weight, volume or count instead.` };
    const { data: line } = await supabase.from('invoice_lines').select('unit_price::text, cost_per_base::text, pack_text, quantity_unit')
      .eq('invoice_id', price.invoice_id).eq('ingredient_id', ing.id).eq('kind', 'product').not('cost_per_base', 'is', null)
      .order('position', { ascending: false }).limit(1).maybeSingle();
    const per = line ? basePerPack(line.unit_price, line.cost_per_base) : null;
    if (!line || !per) return { ok: false, error: `The last invoice for ${ing.name} doesn’t show a pack size. Enter the amount by weight, volume or count instead.` };
    base = per.times(qty);
    packText = packLabel(line).slice(0, 60);
  } else {
    const conv = toIngredientBase(qty, v.unit, { dimension: ing.dimension as Dimension, densityGPerMl: parseAmount(ing.density_g_per_ml), eachWeightG: parseAmount(ing.each_weight_g) });
    if (!conv.ok) return { ok: false, error: ISSUE_TEXT(conversionIssue(conv.issue, { name: ing.name, dimension: ing.dimension as Dimension }, v.unit)) };
    base = conv.value;
  }
  if (!base.greaterThan(0) || base.greaterThanOrEqualTo('1e9')) return { ok: false, error: 'That amount is too large. Check the quantity and unit.' };

  const rows = Array.from({ length: v.weeks }, (_, i) => ({
    org_id: ws.org.id, location_id: loc.id, ingredient_id: ing.id, out_date: addDays(v.date, 7 * i),
    quantity: qtyText, unit: v.unit, base_qty: base.toSignificantDigits(15).toFixed(), pack_text: packText,
    reason: v.reason, note: v.note || null, received: received ? received.toFixed(2) : null, entered_value: entered ? entered.toFixed(2) : null,
    created_by: ws.user.id,
  }));
  const { error } = await supabase.from('stock_out').insert(rows as never);
  if (error) {
    await reportError('action', 'stock-out/add', error);
    return { ok: false, error: 'Couldn’t save that. Please try again.' };
  }
  refresh();
  return { ok: true, added: rows.length };
}

/** Remove an entry (kept in history, no longer counted). */
export async function removeStockOut(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!z.uuid().safeParse(id).success) return { ok: false, error: 'Something went wrong. Refresh and try again.' };
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') return { ok: false, error: 'Only owners, managers and chefs can change this.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('stock_out').update({ deleted_at: new Date().toISOString() })
    .eq('id', id).eq('org_id', ws.org.id).is('deleted_at', null).select('id');
  if (error || !data?.length) {
    if (error) await reportError('action', 'stock-out/remove', error);
    return { ok: false, error: 'Couldn’t remove that. Refresh and try again.' };
  }
  refresh();
  return { ok: true };
}

function refresh() {
  for (const path of ['/invoices/out', '/pnl', '/spending', '/']) revalidatePath(path);
}

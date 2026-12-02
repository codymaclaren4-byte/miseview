import 'server-only';
// Price-jump warnings: a line whose unit cost is more than 3× (or under a third of) the last price paid for the same
// ingredient on another approved invoice. Used to show the warning and, on approval, to require "I've checked".
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseAmount, type Decimal } from '@/core/decimal';
import { priceJump } from '@/core/invoice';

export type LastPrice = { cost: Decimal; date: string | null; supplier: string | null; name: string };

export async function lastPrices(supabase: SupabaseClient, invoiceId: string, lines: { ingredient_id: string | null; cost_per_base: unknown }[]): Promise<Map<string, LastPrice>> {
  const linkedIds = [...new Set(lines.filter((l) => l.ingredient_id && l.cost_per_base !== null).map((l) => l.ingredient_id!))];
  const out = new Map<string, LastPrice>();
  if (!linkedIds.length) return out;
  const { data: prev } = await supabase.from('invoice_lines')
    .select('ingredient_id, cost_per_base::text, ingredients(name), invoices!inner(invoice_date, supplier_name, status)')
    .in('ingredient_id', linkedIds.slice(0, 200)).neq('invoice_id', invoiceId).eq('kind', 'product').not('cost_per_base', 'is', null)
    .eq('invoices.status', 'approved').order('invoice_date', { ascending: false, referencedTable: 'invoices' }).limit(2000);
  type Row = { ingredient_id: string | null; cost_per_base: string | null; ingredients: { name: string } | null; invoices: { invoice_date: string | null; supplier_name: string | null } | null };
  // Newest first per ingredient (sorted here; ordering by a joined column isn't guaranteed across the whole list).
  const sorted = ((prev ?? []) as unknown as Row[]).slice().sort((a, b) => (b.invoices?.invoice_date ?? '').localeCompare(a.invoices?.invoice_date ?? ''));
  for (const r of sorted) {
    const c = parseAmount(r.cost_per_base);
    if (!r.ingredient_id || !c || out.has(r.ingredient_id)) continue;
    out.set(r.ingredient_id, { cost: c, date: r.invoices?.invoice_date ?? null, supplier: r.invoices?.supplier_name ?? null, name: r.ingredients?.name ?? 'this ingredient' });
  }
  return out;
}

export function jumpFor(line: { ingredient_id: string | null; cost_per_base: unknown }, last: Map<string, LastPrice>) {
  const prev = line.ingredient_id ? last.get(line.ingredient_id) : undefined;
  const j = prev ? priceJump(parseAmount(line.cost_per_base), prev.cost) : null;
  return j && prev ? { ...j, prev } : null;
}

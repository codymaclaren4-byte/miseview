import 'server-only';
// Price-jump warnings: a line whose unit cost is more than 3× (or under a third of) the last price paid for the same
// ingredient on another approved invoice. Used to show the warning and, on approval, to require "I've checked".
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseAmount, type Decimal } from '@/core/decimal';
import { priceJump } from '@/core/invoice';
import { fetchAll } from '@/lib/supabase/paging';

export type LastPrice = { cost: Decimal; date: string | null; supplier: string | null; name: string };

export async function lastPrices(supabase: SupabaseClient, invoiceId: string, lines: { ingredient_id: string | null; cost_per_base: unknown }[]): Promise<Map<string, LastPrice>> {
  const linkedIds = [...new Set(lines.filter((l) => l.ingredient_id && l.cost_per_base !== null).map((l) => l.ingredient_id!))];
  const out = new Map<string, LastPrice>();
  if (!linkedIds.length) return out;
  // Every earlier purchase of these items, paged (the API returns at most 1,000 rows, and ordering by the invoice's
  // date isn't possible on this list, so a single capped request could miss the latest price).
  const prev: unknown[] = [];
  for (let i = 0; i < linkedIds.length; i += 100) {
    prev.push(...await fetchAll((a, b) => supabase.from('invoice_lines')
      .select('id, ingredient_id, cost_per_base::text, ingredients(name), invoices!inner(invoice_date, approved_at, supplier_name, status)')
      .in('ingredient_id', linkedIds.slice(i, i + 100)).neq('invoice_id', invoiceId).eq('kind', 'product').not('cost_per_base', 'is', null)
      .eq('invoices.status', 'approved').order('id').range(a, b)));
  }
  type Row = { ingredient_id: string | null; cost_per_base: string | null; ingredients: { name: string } | null; invoices: { invoice_date: string | null; approved_at: string | null; supplier_name: string | null } | null };
  // Newest first per ingredient: by invoice date, then the later approval (same order as the price lookups).
  const sorted = (prev as Row[]).slice().sort((a, b) => (b.invoices?.invoice_date ?? '').localeCompare(a.invoices?.invoice_date ?? '')
    || (b.invoices?.approved_at ?? '').localeCompare(a.invoices?.approved_at ?? ''));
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

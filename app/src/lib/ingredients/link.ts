import 'server-only';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAll } from '@/lib/supabase/paging';
import { dbNum } from '@/lib/supabase/numeric';
import { parseAmount } from '@/core/decimal';
import { unitCost } from '@/core/invoice';
import { costPerBase } from '@/core/costing';
import { keyOf } from '@/core/matching';
import { toLineInput } from '@/lib/invoices/process-helpers';
import type { Dimension } from '@/core/units';

type LineRow = {
  id: string; kind: string; description: string; item_code: string | null; quantity: number | null; unit_price: number | null;
  line_total: number | null; pack_count: number | null; pack_size: number | null; pack_unit: string | null;
  quantity_unit: string | null; catch_weight: boolean; confidence: string; ingredient_id: string | null;
};
type Ingredient = { id: string; dimension: string; density_g_per_ml: number | null; each_weight_g?: number | null };

/** Supplier item key used to remember matches: supplier + item code (or description). */
export function itemKey(supplier: { id: string | null; name: string | null }, line: { item_code: string | null; description: string }) {
  const sup = supplier.id ? `s:${supplier.id}` : `n:${keyOf(supplier.name ?? '')}`;
  const item = line.item_code?.trim() ? `code:${keyOf(line.item_code)}` : `desc:${keyOf(line.description)}`;
  return `${sup}|${item}`.slice(0, 400);
}

/** Price per base unit (g / ml / ea) for one purchased line, or null if it can't be determined exactly. */
export function lineCostPerBase(line: LineRow, ing: Ingredient): string | null {
  if (line.kind !== 'product') return null;
  const li = toLineInput(line);
  const uc = unitCost(li);
  if (!uc || uc.cost.isNegative() || uc.cost.isZero()) return null; // free or credited items are never a price
  const r = costPerBase(uc.cost, uc.unit, { dimension: ing.dimension as Dimension, densityGPerMl: parseAmount(ing.density_g_per_ml), eachWeightG: parseAmount(ing.each_weight_g ?? null) });
  return r.ok ? (dbNum(r.value, 8) as unknown as string) : null;
}

/**
 * For every product line of an invoice: apply remembered matches to unlinked lines, and
 * (re)compute the price per base unit for linked lines. Server-side only.
 */
export async function refreshInvoiceLinks(invoiceId: string) {
  const db = adminClient();
  const { data: inv } = await db.from('invoices').select('org_id, supplier_id, supplier_name').eq('id', invoiceId).single();
  if (!inv) return;
  // A line changed to a credit, fee or tax is no longer a purchase of the ingredient.
  await db.from('invoice_lines').update({ ingredient_id: null, cost_per_base: null, match_source: null })
    .eq('invoice_id', invoiceId).eq('org_id', inv.org_id).neq('kind', 'product').not('ingredient_id', 'is', null);
  const { data: lines } = await db.from('invoice_lines')
    .select('id, kind, description, item_code, quantity, unit_price, line_total, pack_count, pack_size, pack_unit, quantity_unit, catch_weight, confidence, ingredient_id')
    .eq('invoice_id', invoiceId).eq('org_id', inv.org_id).eq('kind', 'product');
  if (!lines?.length) return;

  const keys = lines.map((l) => itemKey({ id: inv.supplier_id, name: inv.supplier_name }, l));
  const { data: remembered } = await db.from('supplier_items').select('item_key, ingredient_id').eq('org_id', inv.org_id).in('item_key', keys);
  const byKey = new Map((remembered ?? []).map((r) => [r.item_key, r.ingredient_id]));

  const ingIds = new Set<string>();
  lines.forEach((l, i) => { const id = l.ingredient_id ?? byKey.get(keys[i]); if (id) ingIds.add(id); });
  const { data: ings } = ingIds.size ? await db.from('ingredients').select('id, dimension, density_g_per_ml, each_weight_g').eq('org_id', inv.org_id).in('id', [...ingIds]) : { data: [] };
  const ingMap = new Map((ings ?? []).map((g) => [g.id, g]));

  for (const [i, l] of lines.entries()) {
    const rememberedId = l.ingredient_id ? null : byKey.get(keys[i]) ?? null;
    const ingId = l.ingredient_id ?? rememberedId;
    if (!ingId) continue;
    const ing = ingMap.get(ingId);
    if (!ing) continue;
    const cpb = lineCostPerBase(l, ing);
    await db.from('invoice_lines').update({
      ingredient_id: ingId,
      cost_per_base: cpb as unknown as number | null,
      ...(rememberedId ? { match_source: 'remembered' as const } : {}),
    }).eq('id', l.id);
  }
}

/** Recompute prices for every line linked to an ingredient (after its unit/density changes). */
export async function refreshIngredientPrices(ingredientId: string) {
  const db = adminClient();
  const { data: ing } = await db.from('ingredients').select('id, org_id, dimension, density_g_per_ml, each_weight_g').eq('id', ingredientId).single();
  if (!ing) return;
  // Every purchase of this ingredient, however many years of invoices (paged).
  const lines = await fetchAll((a, b) => db.from('invoice_lines')
    .select('id, kind, description, item_code, quantity, unit_price, line_total, pack_count, pack_size, pack_unit, quantity_unit, catch_weight, confidence, ingredient_id')
    .eq('ingredient_id', ingredientId).eq('org_id', ing.org_id).order('id').range(a, b));
  for (const l of lines) {
    await db.from('invoice_lines').update({ cost_per_base: lineCostPerBase(l, ing) as unknown as number | null }).eq('id', l.id);
  }
}

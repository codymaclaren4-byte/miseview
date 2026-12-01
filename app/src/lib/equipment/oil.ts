import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { adminClient } from '@/lib/supabase/admin';
import { Decimal, parseAmount, type Decimal as D } from '@/core/decimal';
import { addDays, type IngredientInfo } from '@/core/costing';
import { computeFryerOil, OIL_TYPES, type FryerIn, type OilResult, type OilType } from '@/core/fryer';
import { purchaseUnit } from '@/core/invoice';
import { convert, dimensionOf, normalizeUnit } from '@/core/units';
import { toLineInput } from '@/lib/invoices/process-helpers';
import { fetchAll } from '@/lib/supabase/paging';

export const OIL_WINDOW_DAYS = 56; // 8 weeks: smooths bulk oil buying

export type OilGroup = {
  ingredientId: string;
  ingredientName: string;
  windowStart: string;
  windowEnd: string;
  densityGPerMl: D;
  result: OilResult;
  pricePerG: D | null;
  usedInRecipes: boolean;
  alsoWeeklyUsage: boolean;
};
export type FryerOil = { perOrder: Map<string, D>; friedItems: Set<string>; groups: OilGroup[]; unlinkedFryers: string[] };

/** Grams of oil in `qty unit`, converting volume with the oil's density. Null if the unit can't be converted. */
function toGrams(qty: D, unit: string, density: D): D | null {
  const u = normalizeUnit(unit);
  if (!u) return null;
  const dim = dimensionOf(u);
  if (dim === 'mass') return convert(qty, u, 'g');
  if (dim === 'volume') return convert(qty, u, 'ml').times(density);
  return null;
}

/**
 * Fryer oil cost per fried order, as of `asOf`, over the preceding 8 weeks (or since logging started).
 * Uses the caller's client for kitchen data (row-level security). Sales quantities of the fried items are
 * summed with the server client, only for this organization, only after the caller could read its fryers.
 */
export async function loadFryerOil(
  supabase: SupabaseClient<Database>, orgId: string, asOf: string,
  ingredients: Map<string, IngredientInfo>, prices: Map<string, D>,
): Promise<FryerOil> {
  const out: FryerOil = { perOrder: new Map(), friedItems: new Set(), groups: [], unlinkedFryers: [] };
  const [{ data: fryers }, { data: items }] = await Promise.all([
    supabase.from('equipment').select('id, name, location_id, capacity_qty, capacity_unit, oil_ingredient_id, oil_type, oil_density, tracking, change_every_days, created_at')
      .eq('org_id', orgId).eq('kind', 'fryer').eq('active', true),
    supabase.from('equipment_menu_items').select('equipment_id, menu_item_id, fried_qty, fried_unit').eq('org_id', orgId),
  ]);
  if (!fryers?.length || !items?.length) return out;
  for (const it of items) out.friedItems.add(it.menu_item_id);

  const byOil = new Map<string, typeof fryers>();
  for (const f of fryers) {
    if (!f.oil_ingredient_id || !ingredients.has(f.oil_ingredient_id)) { out.unlinkedFryers.push(f.name); continue; }
    byOil.set(f.oil_ingredient_id, [...(byOil.get(f.oil_ingredient_id) ?? []), f]);
  }

  for (const [oilId, group] of byOil) {
    const ing = ingredients.get(oilId)!;
    const density = ing.densityGPerMl ?? parseAmount(group[0].oil_density) ?? new Decimal(OIL_TYPES[(group[0].oil_type ?? 'other') as OilType]?.density ?? '0.92');
    // Window: 8 weeks ending asOf, or since every logging fryer on this oil has logs (a fryer's log starts when it's
    // set up; counting before that would look like missed oil changes).
    let start = addDays(asOf, -(OIL_WINDOW_DAYS - 1));
    const logStarts = group.filter((f) => f.tracking === 'log').map((f) => f.created_at.slice(0, 10));
    if (logStarts.length) { const latest = logStarts.sort()[logStarts.length - 1]; if (latest > start) start = latest; }
    const windowDays = Math.max(0, Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1);

    const groupItems = items.filter((i) => group.some((f) => f.id === i.equipment_id));
    const menuIds = new Set(groupItems.map((i) => i.menu_item_id));
    // Oil is bought and used where the fryers are: count sales and oil purchases at those locations only.
    const locs = [...new Set(group.map((f) => f.location_id))];
    const [{ data: changes }, lines, { data: used }, { data: weekly }, ...salesByLoc] = await Promise.all([
      supabase.from('oil_changes').select('equipment_id').in('equipment_id', group.map((f) => f.id))
        .gte('changed_at', `${start}T00:00:00Z`).lte('changed_at', `${asOf}T23:59:59.999Z`),
      fetchAll((a, b) => supabase.from('invoice_lines').select('id, kind, quantity, unit_price, line_total, pack_count, pack_size, pack_unit, quantity_unit, catch_weight, confidence, invoices!inner(status, invoice_date, location_id)')
        .eq('ingredient_id', oilId).eq('kind', 'product').eq('invoices.status', 'approved').gte('invoices.invoice_date', start).lte('invoices.invoice_date', asOf)
        .in('invoices.location_id', locs).order('id').range(a, b)),
      supabase.from('recipe_lines').select('id').eq('ingredient_id', oilId).limit(1),
      supabase.from('ongoing_usage').select('id').eq('ingredient_id', oilId).eq('active', true).limit(1),
      // Sales are summed in the database (server client: chefs see oil per order, not the sales themselves).
      ...locs.map((loc) => fetchAll((a, b) => adminClient().rpc('sales_by_item', { p_org: orgId, p_from: start, p_to: asOf, p_location: loc }).range(a, b))),
    ]);

    const changeCount = new Map<string, number>();
    for (const c of changes ?? []) changeCount.set(c.equipment_id, (changeCount.get(c.equipment_id) ?? 0) + 1);
    const soldQty = new Map<string, D>();
    for (const s of salesByLoc.flat()) {
      if (!s.menu_item_id || !menuIds.has(s.menu_item_id)) continue;
      soldQty.set(s.menu_item_id, (soldQty.get(s.menu_item_id) ?? new Decimal(0)).plus(parseAmount(s.quantity) ?? 0));
    }
    let boughtG = new Decimal(0);
    for (const l of lines) {
      const input = toLineInput(l);
      const pu = purchaseUnit(input);
      if (!pu || !input.quantity) continue;
      const g = toGrams(pu.amount.times(input.quantity), pu.unit, density);
      if (g) boughtG = boughtG.plus(g);
    }
    const priceBase = prices.get(oilId) ?? null;
    const pricePerG = !priceBase ? null : ing.dimension === 'mass' ? priceBase : ing.dimension === 'volume' ? priceBase.dividedBy(density) : null;

    const fryerIn: FryerIn[] = group.map((f) => {
      const cap = parseAmount(f.capacity_qty);
      const every = parseAmount(f.change_every_days);
      return {
        id: f.id, name: f.name,
        capacityG: cap && f.capacity_unit ? toGrams(cap, f.capacity_unit, density) : null,
        mode: f.tracking === 'log' ? 'log' : 'schedule',
        changes: f.tracking === 'log' ? new Decimal(changeCount.get(f.id) ?? 0) : every && every.greaterThan(0) ? new Decimal(windowDays).dividedBy(every) : new Decimal(0),
        items: groupItems.filter((i) => i.equipment_id === f.id).flatMap((i) => {
          const g = toGrams(parseAmount(i.fried_qty) ?? new Decimal(0), i.fried_unit, density);
          return g && g.greaterThan(0) ? [{ menuItemId: i.menu_item_id, friedG: g }] : [];
        }),
      };
    });
    const result = computeFryerOil({ fryers: fryerIn, soldQty, boughtG, pricePerG, windowDays });
    for (const [k, v] of result.perOrder) out.perOrder.set(k, (out.perOrder.get(k) ?? new Decimal(0)).plus(v));
    out.groups.push({
      ingredientId: oilId, ingredientName: ing.name, windowStart: start, windowEnd: asOf, densityGPerMl: density, result, pricePerG,
      usedInRecipes: (used ?? []).length > 0, alsoWeeklyUsage: (weekly ?? []).length > 0,
    });
  }
  return out;
}

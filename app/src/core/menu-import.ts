// Menu import from a POS (Square catalog or any POS's item/price export). Pure: no I/O.
// POS items are compared with the MiseView menu by the same name key sales use, so a menu item
// created here also matches its sales automatically.
import { Decimal, parseAmount } from './decimal';
import { itemKeyOf, type Mapping } from './csv';
import { moneyOf, squareItemName, type SqMoney } from './pos';

export type PosMenuItem = { key: string; name: string; price: string | null; category: string | null; alcohol: boolean; priceVaries: boolean };
export type MenuRow = PosMenuItem & { status: 'new' | 'price' | 'same' | 'no_price'; menuItemId: string | null; currentPrice: string | null };

// ---- Square catalog -------------------------------------------------------
type SqObj = {
  type?: string; id?: string; is_deleted?: boolean;
  item_data?: { name?: string; is_archived?: boolean; is_alcoholic?: boolean; categories?: { id?: string }[]; category_id?: string; reporting_category?: { id?: string }; variations?: SqObj[] };
  item_variation_data?: { item_id?: string; name?: string; pricing_type?: string; price_money?: SqMoney; location_overrides?: { price_money?: SqMoney }[] };
  category_data?: { name?: string };
};

/** One row per sellable variation ("Burger (Double)"), the same names sales sync uses. */
export function squareCatalogToMenu(objects: SqObj[]): PosMenuItem[] {
  const cats = new Map<string, string>();
  const looseVars = new Map<string, SqObj[]>();
  for (const o of objects) {
    if (o.is_deleted) continue;
    if (o.type === 'CATEGORY' && o.id && o.category_data?.name) cats.set(o.id, o.category_data.name);
    if (o.type === 'ITEM_VARIATION' && o.item_variation_data?.item_id) {
      looseVars.set(o.item_variation_data.item_id, [...(looseVars.get(o.item_variation_data.item_id) ?? []), o]);
    }
  }
  const out = new Map<string, PosMenuItem>();
  for (const o of objects) {
    if (o.type !== 'ITEM' || o.is_deleted || !o.item_data || o.item_data.is_archived) continue;
    const d = o.item_data;
    const vars = (d.variations?.length ? d.variations : looseVars.get(o.id ?? '')) ?? [];
    const catId = d.categories?.[0]?.id ?? d.reporting_category?.id ?? d.category_id;
    for (const v of vars) {
      if (v.is_deleted) continue;
      const vd = v.item_variation_data ?? {};
      const name = squareItemName(d.name, vd.name).slice(0, 160);
      const key = itemKeyOf(name);
      if (!key) continue;
      // Two different Square items with the same name (a Margarita pizza and a Margarita cocktail): never auto-price.
      if (out.has(key)) { out.get(key)!.priceVaries = true; continue; }
      const fixed = vd.pricing_type !== 'VARIABLE_PRICING' && typeof vd.price_money?.amount === 'number';
      const price = fixed ? moneyOf(vd.price_money).toFixed(2) : null;
      const overrides = (vd.location_overrides ?? []).map((l) => (typeof l.price_money?.amount === 'number' ? moneyOf(l.price_money).toFixed(2) : null)).filter((p): p is string => p !== null);
      out.set(key, { key, name, price, category: (catId && cats.get(catId)) || null, alcohol: d.is_alcoholic === true, priceVaries: overrides.some((p) => p !== price) });
    }
  }
  return [...out.values()];
}

// ---- Any POS export (CSV) -------------------------------------------------
export type MenuMapping = { headerRow: number; name: number | null; variation: number | null; price: number | null; category: number | null };

export function detectMenuMapping(rows: string[][]): MenuMapping {
  for (let h = 0; h < Math.min(rows.length, 15); h++) {
    const cells = rows[h].map((c) => c.toLowerCase().trim());
    const find = (re: RegExp, not?: RegExp) => { const i = cells.findIndex((c) => re.test(c) && !(not && not.test(c))); return i === -1 ? null : i; };
    const name = find(/^(item( name)?|menu item|name|product( name)?|item description|description)$/) ?? find(/item|product|name/, /variation|category|group|id$|sku|modifier/);
    const price = find(/^(price|unit price|item price|menu price|base price|default price|price \(.*\))$/) ?? find(/price/, /cost|qty|quantity|sales|total|tax/);
    if (name !== null && price !== null) {
      return { headerRow: h, name, price, variation: find(/variation|price point|size|option name/), category: find(/categor|menu group|group|department|reporting/) };
    }
  }
  return { headerRow: 0, name: null, variation: null, price: null, category: null };
}

export function menuFromRows(rows: string[][], m: MenuMapping): { items: PosMenuItem[]; skipped: number } {
  const out = new Map<string, PosMenuItem>();
  let skipped = 0;
  if (m.name === null) return { items: [], skipped: rows.length };
  for (const r of rows.slice(m.headerRow + 1)) {
    const base = (r[m.name] ?? '').trim();
    if (!base || /^(total|grand total|subtotal)s?:?$/i.test(base)) { skipped++; continue; }
    const name = squareItemName(base, m.variation !== null ? r[m.variation] : null).slice(0, 160);
    const key = itemKeyOf(name);
    const rawPrice = m.price !== null ? (r[m.price] ?? '').replace(/[$€£\s]/g, '') : '';
    const p = rawPrice ? parseAmount(rawPrice) : null;
    if (!key || out.has(key)) { skipped++; continue; }
    out.set(key, { key, name, price: p && p.greaterThanOrEqualTo(0) && p.lessThan(100000) ? p.toFixed(2) : null, category: m.category !== null ? (r[m.category] ?? '').trim().slice(0, 60) || null : null, alcohol: false, priceVaries: false });
  }
  return { items: [...out.values()], skipped };
}

// ---- Compare with the MiseView menu --------------------------------------
export function compareMenu(pos: PosMenuItem[], menu: { id: string; name_key: string; price: string | number | null }[], aliases: { alias_key: string; menu_item_id: string }[]): MenuRow[] {
  const byKey = new Map(menu.map((m) => [m.name_key, m]));
  const byId = new Map(menu.map((m) => [m.id, m]));
  const alias = new Map(aliases.map((a) => [a.alias_key, a.menu_item_id]));
  // Several POS items pointing at one menu item ("Coke (Small)" $2 and "Coke (Large)" $3 both matched to "Coke"):
  // its price is ambiguous, so it is never changed automatically.
  const hitOf = (p: PosMenuItem) => (alias.has(p.key) ? byId.get(alias.get(p.key)!) : undefined) ?? byKey.get(p.key);
  const prices = new Map<string, Set<string | null>>();
  for (const p of pos) { const h = hitOf(p); if (h) prices.set(h.id, (prices.get(h.id) ?? new Set()).add(p.price)); }
  return pos.map((p0) => {
    const hit = hitOf(p0);
    const p = hit && (prices.get(hit.id)?.size ?? 0) > 1 ? { ...p0, priceVaries: true } : p0;
    const current = hit?.price === null || hit?.price === undefined ? null : new Decimal(String(hit.price)).toFixed(2);
    // A new item with more than one price (by location, by menu) is added WITHOUT a price, for the restaurant to enter.
    const status: MenuRow['status'] = !hit ? (p.price === null || p.priceVaries ? 'no_price' : 'new') : p.price !== null && p.price !== current && !p.priceVaries ? 'price' : 'same';
    return { ...p, price: !hit && p.priceVaries ? null : p.price, status, menuItemId: hit?.id ?? null, currentPrice: current };
  });
}

export type { Mapping };

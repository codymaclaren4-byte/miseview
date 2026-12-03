// PRESSURE TEST on the real STAGING database (synthetic data only, everything removed afterwards).
// Builds PRESSURE_N restaurants (default 5) across 10 business models, each with 6 weeks of invoices, recipes, menu,
// daily sales, stock going out, credits and fees, then checks the app's numbers against an independent answer key
// computed here with plain decimal math (no app code): weekly P&L per restaurant and per location, month-to-date,
// stock-out values, recap rules, tenant isolation, and (PRESSURE_PAGES=1) that every main page renders for each owner.
// Run: PRESSURE_N=20 PRESSURE_PAGES=1 npx vitest run --config vitest.staging.config.mts test/pressure.int.test.ts
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import DecimalJs from 'decimal.js';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, loadEnv } from './staging-env';

const D = DecimalJs.clone({ precision: 40, rounding: DecimalJs.ROUND_HALF_UP });
type Dec = InstanceType<typeof D>;
const env = loadEnv();
const N = Math.max(1, Math.min(40, Number(process.env.PRESSURE_N ?? 5)));
const PAGES = process.env.PRESSURE_PAGES === '1';
const APP = process.env.PRESSURE_APP_URL ?? 'http://localhost:3000';
async function admin() { const { adminClient } = await import('@/lib/supabase/admin'); return adminClient(); }

// ---------------------------------------------------------------------------------------------------------------
// Independent answer key: unit factors to base units (g / ml / each), conversions as defined in the product rules.
const F: Record<string, string> = { g: '1', kg: '1000', oz: '28.349523125', lb: '453.59237', ml: '1', l: '1000', tsp: '4.92892159375', tbsp: '14.78676478125', 'fl oz': '29.5735295625', cup: '236.5882365', pt: '473.176473', qt: '946.352946', gal: '3785.411784', ea: '1', dozen: '12' };
const DIM: Record<string, 'mass' | 'volume' | 'count'> = { g: 'mass', kg: 'mass', oz: 'mass', lb: 'mass', ml: 'volume', l: 'volume', tsp: 'volume', tbsp: 'volume', 'fl oz': 'volume', cup: 'volume', pt: 'volume', qt: 'volume', gal: 'volume', ea: 'count', dozen: 'count' };
const PACK: Record<string, string> = { LB: 'lb', KG: 'kg', OZ: 'oz', GAL: 'gal', L: 'l', QT: 'qt', EA: 'ea' };

type Ing = { k: string; name: string; dim: 'mass' | 'volume' | 'count'; cat: string; yieldPct?: number; density?: number; eachG?: number; notFood?: boolean; pack: [number, number, string]; price: number; sup: string };
const CATALOG: Ing[] = [
  { k: 'beef', name: 'Ground beef', dim: 'mass', cat: 'meat', pack: [1, 10, 'LB'], price: 52, sup: 'meat' },
  { k: 'chicken', name: 'Chicken thigh', dim: 'mass', cat: 'poultry', yieldPct: 90, pack: [4, 10, 'LB'], price: 118, sup: 'meat' },
  { k: 'salmon', name: 'Salmon side', dim: 'mass', cat: 'seafood', yieldPct: 85, pack: [1, 10, 'LB'], price: 131, sup: 'meat' },
  { k: 'flour', name: 'Flour', dim: 'mass', cat: 'dry_goods', pack: [1, 50, 'LB'], price: 26, sup: 'broad' },
  { k: 'sugar', name: 'Sugar', dim: 'mass', cat: 'dry_goods', pack: [1, 25, 'KG'], price: 41, sup: 'broad' },
  { k: 'butter', name: 'Butter', dim: 'mass', cat: 'dairy', pack: [36, 1, 'LB'], price: 151, sup: 'broad' },
  { k: 'milk', name: 'Whole milk', dim: 'volume', cat: 'dairy', pack: [4, 1, 'GAL'], price: 19.6, sup: 'broad' },
  { k: 'cream', name: 'Heavy cream', dim: 'volume', cat: 'dairy', pack: [12, 1, 'QT'], price: 58, sup: 'broad' },
  { k: 'eggs', name: 'Eggs', dim: 'count', cat: 'dairy', eachG: 50, pack: [1, 180, 'EA'], price: 48, sup: 'broad' },
  { k: 'cheese', name: 'Mozzarella', dim: 'mass', cat: 'dairy', pack: [6, 5, 'LB'], price: 102, sup: 'broad' },
  { k: 'tomato', name: 'Tomatoes', dim: 'mass', cat: 'produce', yieldPct: 92, pack: [1, 25, 'LB'], price: 36, sup: 'produce' },
  { k: 'lettuce', name: 'Romaine', dim: 'mass', cat: 'produce', yieldPct: 75, pack: [1, 20, 'LB'], price: 33, sup: 'produce' },
  { k: 'onion', name: 'Onions', dim: 'mass', cat: 'produce', yieldPct: 88, eachG: 225, pack: [1, 50, 'LB'], price: 29, sup: 'produce' },
  { k: 'potato', name: 'Potatoes', dim: 'mass', cat: 'produce', yieldPct: 80, pack: [1, 50, 'LB'], price: 31, sup: 'produce' },
  { k: 'oil', name: 'Canola oil', dim: 'volume', cat: 'dry_goods', density: 0.92, pack: [1, 18, 'L'], price: 44, sup: 'broad' },
  { k: 'honey', name: 'Honey', dim: 'mass', cat: 'dry_goods', density: 1.42, pack: [1, 5, 'LB'], price: 27, sup: 'broad' },
  { k: 'coffee', name: 'Coffee beans', dim: 'mass', cat: 'beverage', pack: [1, 5, 'LB'], price: 66, sup: 'broad' },
  { k: 'bun', name: 'Burger buns', dim: 'count', cat: 'bakery', pack: [1, 48, 'EA'], price: 31, sup: 'broad' },
  { k: 'tortilla', name: 'Tortillas', dim: 'count', cat: 'bakery', pack: [1, 120, 'EA'], price: 22, sup: 'broad' },
  { k: 'rice', name: 'Rice', dim: 'mass', cat: 'dry_goods', pack: [1, 25, 'LB'], price: 24, sup: 'broad' },
  { k: 'tofu', name: 'Tofu', dim: 'mass', cat: 'produce', pack: [1, 12, 'LB'], price: 34, sup: 'produce' },
  { k: 'yeast', name: 'Yeast', dim: 'mass', cat: 'dry_goods', pack: [1, 1, 'LB'], price: 9, sup: 'broad' },
  { k: 'beer', name: 'Lager keg', dim: 'volume', cat: 'alcohol', pack: [1, 15.5, 'GAL'], price: 199, sup: 'bev' },
  { k: 'wine', name: 'House wine', dim: 'volume', cat: 'alcohol', pack: [12, 750, 'ML' as never], price: 120, sup: 'bev' },
  { k: 'cups', name: 'To-go cups', dim: 'count', cat: 'packaging', notFood: true, pack: [1, 1000, 'EA'], price: 70, sup: 'broad' },
];
PACK.ML = 'ml';
const ING = Object.fromEntries(CATALOG.map((i) => [i.k, i]));

type Line = [ref: string, qty: number, unit: string];
type Prep = { k: string; name: string; yq: number; yu: string; lines: Line[] };
const PREPS: Prep[] = [
  { k: 'sauce', name: 'House sauce', yq: 2, yu: 'qt', lines: [['oil', 1, 'l'], ['honey', 4, 'tbsp'], ['onion', 2, 'ea']] },
  { k: 'dough', name: 'Pizza dough', yq: 10, yu: 'lb', lines: [['flour', 6, 'lb'], ['yeast', 50, 'g'], ['oil', 100, 'g']] },
  { k: 'pizzasauce', name: 'Pizza sauce', yq: 1, yu: 'gal', lines: [['tomato', 8, 'lb'], ['@sauce', 1, 'cup']] },
  { k: 'custard', name: 'Custard', yq: 1, yu: 'gal', lines: [['milk', 3, 'qt'], ['eggs', 12, 'ea'], ['sugar', 1, 'lb'], ['cream', 1, 'pt']] },
  { k: 'cake', name: 'Honey cake batter', yq: 4, yu: 'kg', lines: [['flour', 1.5, 'kg'], ['honey', 0.5, 'cup'], ['eggs', 600, 'g'], ['butter', 1, 'lb']] },
];
const PREP = Object.fromEntries(PREPS.map((p) => [p.k, p]));

type Item = { name: string; price: number; daily: number; alcohol?: boolean; lines: Line[] };
type Model = { key: string; label: string; locations: number; scale: number; items: Item[]; stockOut?: boolean; credits?: boolean; cups?: boolean };
const MODELS: Model[] = [
  { key: 'burger', label: 'Burger bar', locations: 1, scale: 1, items: [
    { name: 'Smash burger', price: 13, daily: 60, lines: [['bun', 1, 'ea'], ['beef', 5, 'oz'], ['cheese', 1, 'oz'], ['lettuce', 0.5, 'oz'], ['tomato', 1, 'oz'], ['@sauce', 1, 'fl oz']] },
    { name: 'Fries', price: 5, daily: 70, lines: [['potato', 8, 'oz'], ['oil', 1, 'fl oz']] }] },
  { key: 'fine', label: 'Fine dining', locations: 1, scale: 0.4, items: [
    { name: 'Salmon, beurre blanc', price: 38, daily: 25, lines: [['salmon', 7, 'oz'], ['butter', 1.5, 'oz'], ['cream', 2, 'fl oz'], ['potato', 5, 'oz']] },
    { name: 'Crème caramel', price: 14, daily: 20, lines: [['@custard', 6, 'fl oz'], ['sugar', 1, 'oz']] }] },
  { key: 'pizza', label: 'Pizzeria', locations: 1, scale: 1, items: [
    { name: 'Margherita', price: 17, daily: 55, lines: [['@dough', 12, 'oz'], ['cheese', 5, 'oz'], ['@pizzasauce', 4, 'fl oz']] },
    { name: 'Garlic knots', price: 7, daily: 30, lines: [['@dough', 4, 'oz'], ['butter', 0.5, 'oz']] }] },
  { key: 'coffee', label: 'Coffee shop', locations: 1, scale: 1.5, cups: true, items: [
    { name: 'Latte', price: 5.25, daily: 120, lines: [['coffee', 0.6, 'oz'], ['milk', 8, 'fl oz']] },
    { name: 'Drip coffee', price: 3, daily: 90, lines: [['coffee', 0.5, 'oz'], ['cream', 0.5, 'fl oz']] }] },
  { key: 'pub', label: 'Gastropub (bar-heavy)', locations: 1, scale: 1, items: [
    { name: 'Pub burger', price: 16, daily: 35, lines: [['bun', 1, 'ea'], ['beef', 6, 'oz'], ['cheese', 1, 'oz']] },
    { name: 'Pint of lager', price: 7, daily: 160, alcohol: true, lines: [['beer', 16, 'fl oz']] },
    { name: 'Glass of wine', price: 11, daily: 60, alcohol: true, lines: [['wine', 6, 'fl oz']] }] },
  { key: 'taqueria', label: 'Taqueria (3 locations)', locations: 3, scale: 1, items: [
    { name: 'Chicken tacos', price: 12, daily: 45, lines: [['tortilla', 3, 'ea'], ['chicken', 4, 'oz'], ['onion', 0.25, 'ea'], ['tomato', 1.5, 'oz']] },
    { name: 'Rice bowl', price: 11, daily: 25, lines: [['rice', 6, 'oz'], ['chicken', 3, 'oz'], ['lettuce', 1, 'oz']] }] },
  { key: 'truck', label: 'Diner selling to a food truck', locations: 1, scale: 1, stockOut: true, items: [
    { name: 'Fried chicken plate', price: 15, daily: 40, lines: [['chicken', 8, 'oz'], ['flour', 1, 'oz'], ['oil', 2, 'fl oz'], ['potato', 6, 'oz']] }] },
  { key: 'bakery', label: 'Bakery', locations: 1, scale: 1, items: [
    { name: 'Honey cake slice', price: 6.5, daily: 50, lines: [['@cake', 4, 'oz'], ['honey', 1, 'tsp']] },
    { name: 'Custard tart', price: 5.5, daily: 40, lines: [['@custard', 3, 'fl oz'], ['butter', 0.75, 'oz'], ['flour', 1.5, 'oz']] }] },
  { key: 'catering', label: 'Catering company', locations: 1, scale: 8, credits: true, items: [
    { name: 'Chicken & rice (per guest)', price: 18, daily: 30, lines: [['chicken', 6, 'oz'], ['rice', 5, 'oz'], ['onion', 0.5, 'ea']] },
    { name: 'Salmon (per guest)', price: 27, daily: 12, lines: [['salmon', 6, 'oz'], ['potato', 6, 'oz'], ['butter', 1, 'oz']] }] },
  { key: 'vegan', label: 'Vegan bowls', locations: 1, scale: 1, items: [
    { name: 'Tofu bowl', price: 14, daily: 55, lines: [['tofu', 5, 'oz'], ['rice', 6, 'oz'], ['lettuce', 2, 'oz'], ['honey', 1, 'tbsp'], ['oil', 0.5, 'fl oz']] }] },
];

// Six whole weeks, Mon–Sun, all finished.
const WEEKS = ['2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'];
const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const DAYS = Array.from({ length: 42 }, (_, i) => addDays(WEEKS[0], i));
const keyOf = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const money = (d: Dec) => d.toDecimalPlaces(2, D.ROUND_HALF_UP);

// Seeded random per restaurant so failures can be reproduced.
function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Base amount of `qty unit` of an ingredient (product rule: weight↔volume needs density, pieces↔weight needs each weight).
function toBase(qty: Dec, unit: string, ing: Ing): Dec {
  const ud = DIM[unit]; const v = qty.times(F[unit]);
  if (ud === ing.dim) return v;
  if (ud === 'volume' && ing.dim === 'mass') return v.times(ing.density!);
  if (ud === 'mass' && ing.dim === 'volume') return v.dividedBy(ing.density!);
  if (ud === 'count' && ing.dim === 'mass') return v.times(ing.eachG!);
  if (ud === 'mass' && ing.dim === 'count') return v.dividedBy(ing.eachG!);
  throw new Error(`no conversion ${unit} -> ${ing.dim}`);
}
const perPackBase = (i: Ing) => new D(i.pack[0]).times(i.pack[1]).times(F[PACK[i.pack[2]]]);

/** Cost of `qty unit` of a line given prices per base unit (as purchased: divided by usable yield). */
function lineCost(ref: string, qty: Dec, unit: string, prices: Map<string, Dec>): Dec {
  if (ref.startsWith('@')) {
    const p = PREP[ref.slice(1)];
    const batch = p.lines.reduce((a, [r, q, u]) => a.plus(lineCost(r, new D(q), u, prices)), new D(0));
    return batch.dividedBy(new D(p.yq)).times(qty.times(F[unit]).dividedBy(F[p.yu]));
  }
  const ing = ING[ref];
  const price = prices.get(ref);
  if (!price) throw new Error(`no price for ${ref}`);
  return toBase(qty, unit, ing).dividedBy(new D(ing.yieldPct ?? 100).dividedBy(100)).times(price);
}

// ---------------------------------------------------------------------------------------------------------------
type Org = {
  model: Model; seed: number; id: string; owner: { id: string; email: string; password: string; client: SupabaseClient };
  locs: string[]; ingId: Record<string, string>; menuId: Record<string, string>;
  // answer key inputs
  purchases: { date: string; loc: number; ing: string | null; total: Dec; cat: string; kind: string; costPerBase: Dec | null; approvedAt: string; position: number; approved: boolean }[];
  sales: { date: string; loc: number; item: Item; qty: number; net: Dec }[];
  stockOut: { date: string; loc: number; ing: string; base: Dec; entered: Dec | null }[];
};
const orgs: Org[] = [];
const checked: Record<string, number> = {};
const count = (k: string, n = 1) => { checked[k] = (checked[k] ?? 0) + n; };
const perOrg: Record<string, unknown>[] = [];
const timings: Record<string, number[]> = {};
const time = async <T>(label: string, fn: () => Promise<T>) => { const t = performance.now(); try { return await fn(); } finally { (timings[label] ??= []).push(performance.now() - t); } };

async function makeOwner(label: string) {
  const db = await admin();
  const email = `int-pressure-${label}-${randomBytes(4).toString('hex')}@example.com`;
  const password = `Int-${randomBytes(12).toString('hex')}A1`;
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `Pressure ${label} (synthetic)` } });
  if (error || !data.user) throw new Error(`createUser: ${error?.message}`);
  const client = createClient(env.url, env.pub, { auth: { persistSession: false } });
  const { error: e2 } = await client.auth.signInWithPassword({ email, password });
  if (e2) throw e2;
  return { id: data.user.id, email, password, client };
}

async function buildOrg(model: Model, n: number): Promise<Org> {
  const db = await admin();
  const r = rng(1000 + n * 7919);
  const owner = await makeOwner(`${model.key}${n}`);
  const id = (await owner.client.rpc('create_organization', { p_name: `Pressure ${n} ${model.label} (synthetic)`, p_location_name: 'Location 1', p_timezone: 'America/Chicago' })).data as string;
  if (!id) throw new Error('create_organization failed');
  await db.from('subscriptions').update({ status: 'beta' }).eq('org_id', id);
  for (let l = 2; l <= model.locations; l++) {
    const { error } = await owner.client.from('locations').insert({ org_id: id, name: `Location ${l}` });
    if (error) throw error;
  }
  const locs = ((await db.from('locations').select('id, name').eq('org_id', id).order('name')).data ?? []).map((l) => l.id);
  const org: Org = { model, seed: n, id, owner, locs, ingId: {}, menuId: {}, purchases: [], sales: [], stockOut: [] };

  // Ingredients used by this model (recipes, preps, plus cups and the never-bought stock-out item).
  const used = new Set<string>();
  const walk = (lines: Line[]) => lines.forEach(([ref]) => (ref.startsWith('@') ? walk(PREP[ref.slice(1)].lines) : used.add(ref)));
  model.items.forEach((i) => walk(i.lines));
  if (model.cups) used.add('cups');
  if (model.stockOut) used.add('tofu');
  const { data: ings, error: ie } = await owner.client.from('ingredients').insert([...used].map((k) => {
    const i = ING[k];
    return { org_id: id, name: i.name, name_key: keyOf(i.name), dimension: i.dim, category: i.cat, yield_pct: i.yieldPct ?? 100, density_g_per_ml: i.density ?? null, each_weight_g: i.eachG ?? null, not_food: i.notFood ?? false };
  }) as never).select('id, name');
  if (ie) throw ie;
  for (const k of used) org.ingId[k] = ings!.find((x) => x.name === ING[k].name)!.id;

  // Preps (only those this model uses, in dependency order), then menu items via the same server function as the app.
  const prepId: Record<string, string> = {};
  const needPrep = (k: string): void => { if (prepId[k]) return; PREP[k].lines.forEach(([ref]) => ref.startsWith('@') && needPrep(ref.slice(1))); prepId[k] = 'pending'; };
  model.items.forEach((i) => i.lines.forEach(([ref]) => ref.startsWith('@') && needPrep(ref.slice(1))));
  const json = (lines: Line[]) => lines.map(([ref, q, u]) => (ref.startsWith('@') ? { sub_recipe_id: prepId[ref.slice(1)], quantity: String(q), unit: u } : { ingredient_id: org.ingId[ref], quantity: String(q), unit: u }));
  for (const k of Object.keys(prepId)) {
    const p = PREP[k];
    const { data, error } = await owner.client.rpc('save_recipe', { p_org: id, p_recipe: null as unknown as string, p_header: { name: p.name, name_key: keyOf(p.name), is_prep: true, yield_qty: String(p.yq), yield_unit: p.yu, category: '', notes: '', status: 'active' }, p_lines: json(p.lines) });
    if (error) throw error;
    prepId[k] = data as string;
  }
  for (const it of model.items) {
    const { data, error } = await owner.client.rpc('save_menu_item', { p_org: id, p_item: null as unknown as string, p_header: { name: it.name, name_key: keyOf(it.name), price: it.price.toFixed(2), category: '', active: true }, p_lines: json(it.lines) });
    if (error) throw error;
    org.menuId[it.name] = data as string;
    if (it.alcohol) { const { error: ae } = await owner.client.from('menu_items').update({ sales_category: 'alcohol' }).eq('id', data as string); if (ae) throw ae; }
  }

  // Daily sales per location; usage drives purchasing with some waste.
  const dow = [1.3, 0.7, 0.8, 0.9, 1.0, 1.4, 1.5];
  const usage = new Map<string, Dec>(); // per (loc|ing|week) as-purchased base
  const addUse = (loc: number, wk: number, lines: Line[], mult: Dec) => {
    for (const [ref, q, u] of lines) {
      if (ref.startsWith('@')) { const p = PREP[ref.slice(1)]; addUse(loc, wk, p.lines, mult.times(new D(q).times(F[u]).dividedBy(F[p.yu])).dividedBy(p.yq)); continue; }
      const ing = ING[ref]; const k = `${loc}|${ref}|${wk}`;
      usage.set(k, (usage.get(k) ?? new D(0)).plus(toBase(new D(q), u, ing).times(mult).dividedBy(new D(ing.yieldPct ?? 100).dividedBy(100))));
    }
  };
  DAYS.forEach((day, di) => {
    for (let l = 0; l < model.locations; l++) for (const it of model.items) {
      const qty = Math.max(0, Math.round(it.daily * model.scale * dow[new Date(`${day}T12:00:00Z`).getUTCDay()] * (0.8 + 0.4 * r()) / model.locations));
      if (!qty) continue;
      const net = money(new D(it.price).times(qty).times(new D(0.96 + 0.04 * r())));
      org.sales.push({ date: day, loc: l, item: it, qty, net });
      addUse(l, Math.floor(di / 7), it.lines, new D(qty));
    }
  });

  // Purchases: per location, each supplier delivers Monday and Thursday; enough packs for half a week plus waste.
  let approvedSeq = 0;
  type Draft = { date: string; loc: number; sup: string; lines: Org['purchases'] };
  const invoices: Draft[] = [];
  for (let l = 0; l < model.locations; l++) for (let w = 0; w < WEEKS.length; w++) for (const off of [0, 3]) {
    const date = addDays(WEEKS[w], off);
    const bySup = new Map<string, Org['purchases']>();
    for (const k of used) {
      const i = ING[k];
      if (k === 'tofu' && model.stockOut) continue; // never bought: its stock-out entry stays unpriced
      if (k === 'cups' && !model.cups) continue;
      const need = k === 'cups' ? perPackBase(i) : (usage.get(`${l}|${k}|${w}`) ?? new D(0)).dividedBy(2).times(1.08 + 0.1 * r()).plus(model.stockOut && k === 'chicken' && off === 3 ? perPackBase(i).times(2) : 0);
      if (!need.greaterThan(0)) continue;
      const packs = need.dividedBy(perPackBase(i)).ceil();
      const drift = 1 + (w * 0.012) + (r() - 0.5) * 0.03;
      const unit = money(new D(i.price).times(drift));
      const total = money(unit.times(packs));
      const list = bySup.get(i.sup) ?? [];
      list.push({ date, loc: l, ing: k, total, cat: i.cat, kind: 'product', costPerBase: unit.dividedBy(perPackBase(i)).toSignificantDigits(12), approvedAt: '', position: list.length, approved: true });
      bySup.set(i.sup, list);
    }
    for (const [sup, lines] of bySup) {
      if (sup === 'broad') lines.push({ date, loc: l, ing: null, total: new D('6.95'), cat: 'other', kind: 'fee', costPerBase: null, approvedAt: '', position: lines.length, approved: true });
      if (model.credits && sup === 'meat' && off === 3) lines.push({ date, loc: l, ing: null, total: new D('-42.50'), cat: 'meat', kind: 'credit', costPerBase: null, approvedAt: '', position: lines.length, approved: true });
      invoices.push({ date, loc: l, sup, lines });
    }
  }
  // One extra invoice left in review (must never count anywhere).
  invoices.push({ date: addDays(WEEKS[5], 2), loc: 0, sup: 'produce', lines: [{ date: addDays(WEEKS[5], 2), loc: 0, ing: null, total: new D('999.00'), cat: 'produce', kind: 'product', costPerBase: null, approvedAt: '', position: 0, approved: false }] });

  const supName: Record<string, string> = { meat: 'Pressure Meats (synthetic)', broad: 'Pressure Foodservice (synthetic)', produce: 'Pressure Produce (synthetic)', bev: 'Pressure Beverage (synthetic)' };
  for (const inv of invoices) {
    const approved = inv.lines[0].approved;
    const approvedAt = new Date(Date.UTC(2026, 9, 1) + (approvedSeq++) * 60_000).toISOString();
    const total = inv.lines.reduce((a, l) => a.plus(l.total), new D(0));
    const { data: h, error } = await db.from('invoices').insert({
      org_id: id, location_id: locs[inv.loc], uploaded_by: owner.id, status: approved ? 'approved' : 'needs_review', invoice_date: inv.date,
      supplier_name: supName[inv.sup], subtotal: total.toFixed(2), tax: '0.00', total: total.toFixed(2), approved_at: approved ? approvedAt : null, user_confirmed: approved,
    } as never).select('id').single();
    if (error) throw error;
    const { error: le } = await db.from('invoice_lines').insert(inv.lines.map((l, p) => ({
      org_id: id, invoice_id: h!.id, position: p, kind: l.kind, description: l.ing ? ING[l.ing].name.toUpperCase() : l.kind === 'fee' ? 'FUEL SURCHARGE' : l.kind === 'credit' ? 'CREDIT: SHORT SHIPPED' : 'UNREVIEWED',
      quantity: '1', unit_price: l.total.toFixed(2), line_total: l.total.toFixed(2), category: l.cat,
      ingredient_id: l.ing ? org.ingId[l.ing] : null, cost_per_base: l.costPerBase ? l.costPerBase.toString() : null,
      ...(l.ing ? { pack_count: ING[l.ing].pack[0], pack_size: ING[l.ing].pack[1], pack_unit: ING[l.ing].pack[2] } : {}),
    })) as never);
    if (le) throw le;
    inv.lines.forEach((l, p) => org.purchases.push({ ...l, position: p, approvedAt }));
  }

  // Sales imports: one weekly file per location.
  for (let l = 0; l < model.locations; l++) for (const w of WEEKS) {
    const rows = org.sales.filter((s) => s.loc === l && s.date >= w && s.date <= addDays(w, 6));
    const net = rows.reduce((a, s) => a.plus(s.net), new D(0));
    const { data: imp, error } = await db.from('sales_imports').insert({ org_id: id, location_id: locs[l], file_name: `pressure-${w}.csv`, file_sha256: randomBytes(32).toString('hex'), period_start: w, period_end: addDays(w, 6), row_count: rows.length, net_sales: net.toFixed(2) } as never).select('id').single();
    if (error) throw error;
    for (let a = 0; a < rows.length; a += 500) {
      const { error: se } = await db.from('sales_lines').insert(rows.slice(a, a + 500).map((s) => ({ org_id: id, import_id: imp!.id, location_id: locs[l], sale_date: s.date, item_name: s.item.name, item_key: keyOf(s.item.name), menu_item_id: org.menuId[s.item.name], quantity: String(s.qty), net_sales: s.net.toFixed(2) })) as never);
      if (se) throw se;
    }
  }

  // Stock going out (food-truck model): 2 cases of chicken every Friday, plus one entry for an item never bought.
  if (model.stockOut) {
    for (const w of WEEKS) {
      const base = perPackBase(ING.chicken).times(2);
      org.stockOut.push({ date: addDays(w, 4), loc: 0, ing: 'chicken', base, entered: null });
    }
    org.stockOut.push({ date: addDays(WEEKS[2], 2), loc: 0, ing: 'tofu', base: new D(5000), entered: null });
    const { error } = await owner.client.from('stock_out').insert(org.stockOut.map((s) => ({ org_id: id, location_id: locs[s.loc], ingredient_id: org.ingId[s.ing], out_date: s.date, quantity: '2', unit: 'pack', base_qty: s.base.toString(), reason: 'sold', note: 'Pressure truck (synthetic)' })) as never);
    if (error) throw error;
  }
  return org;
}

// ---------------------------------------------------------------------------------------------------------------
// Answer key.
function priceAsOf(org: Org, k: string, date: string): Dec | null {
  const c = org.purchases.filter((p) => p.approved && p.ing === k && p.kind === 'product' && p.costPerBase && p.date <= date)
    .sort((a, b) => b.date.localeCompare(a.date) || b.approvedAt.localeCompare(a.approvedAt) || b.position - a.position)[0];
  return c?.costPerBase ?? null;
}
const FOOD = new Set(['produce', 'meat', 'poultry', 'seafood', 'dairy', 'bakery', 'dry_goods', 'frozen', 'beverage']);
function stockOutValue(org: Org, s: Org['stockOut'][number]): Dec | null {
  if (s.entered) return s.entered;
  const p = priceAsOf(org, s.ing, s.date);
  return p ? money(s.base.times(p)) : null;
}
function expectedWeek(org: Org, ws: string, loc: number | null) {
  const we = addDays(ws, 6);
  const inRange = (d: string) => d >= ws && d <= we;
  const sales = org.sales.filter((s) => inRange(s.date) && (loc === null || s.loc === loc));
  const foodSales = sales.filter((s) => !s.item.alcohol).reduce((a, s) => a.plus(s.net), new D(0));
  const bought = org.purchases.filter((p) => p.approved && inRange(p.date) && (loc === null || p.loc === loc) && (p.kind === 'product' || p.kind === 'credit') && FOOD.has(p.cat) && !(p.ing && ING[p.ing].notFood && false))
    .reduce((a, p) => a.plus(p.total), new D(0));
  const outs = org.stockOut.filter((s) => inRange(s.date) && (loc === null || s.loc === loc));
  const outFood = outs.reduce((a, s) => { const v = stockOutValue(org, s); return v && FOOD.has(ING[s.ing].cat) ? a.plus(v) : a; }, new D(0));
  const prices = new Map<string, Dec>();
  for (const k of Object.keys(org.ingId)) { const p = priceAsOf(org, k, we); if (p) prices.set(k, p); }
  const theoretical = sales.filter((s) => !s.item.alcohol).reduce((a, s) => a.plus(s.item.lines.reduce((c, [ref, q, u]) => c.plus(lineCost(ref, new D(q), u, prices)), new D(0)).times(s.qty)), new D(0));
  // PRESSURE_SELFTEST=1 puts a deliberate 1% error in the answer key: the test must then fail (proves it can catch one).
  const purchases = bought.minus(outFood).times(process.env.PRESSURE_SELFTEST === '1' ? '1.01' : '1');
  return { foodSales, purchases, theoretical, unpriced: outs.filter((s) => !stockOutValue(org, s)).length, pct: foodSales.greaterThan(0) ? purchases.dividedBy(foodSales).times(100) : null };
}

// ---------------------------------------------------------------------------------------------------------------
const startedAt = Date.now();
beforeAll(async () => {
  // Build in small batches (realistic load on the database without tripping rate limits).
  const plan = Array.from({ length: N }, (_, i) => ({ model: MODELS[i % MODELS.length], n: i + 1 }));
  for (let i = 0; i < plan.length; i += 5) {
    orgs.push(...await Promise.all(plan.slice(i, i + 5).map((p) => time('build restaurant', () => buildOrg(p.model, p.n)))));
  }
}, 900_000);

afterAll(async () => {
  await cleanup(orgs.map((o) => o.id), orgs.map((o) => o.owner.id));
  const summary = Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, { runs: v.length, avgMs: Math.round(v.reduce((a, b) => a + b, 0) / v.length), maxMs: Math.round(Math.max(...v)) }]));
  const report = { restaurants: N, seconds: Math.round((Date.now() - startedAt) / 1000), checked, timings: summary, restaurantsDetail: perOrg };
  if (process.env.PRESSURE_REPORT) writeFileSync(process.env.PRESSURE_REPORT, JSON.stringify(report, null, 2));
}, 900_000);

const close = (actual: string | null | undefined, expected: Dec | null, tol = '0.005') =>
  expected === null ? actual === null : actual !== null && actual !== undefined && new D(actual).minus(expected).abs().lessThanOrEqualTo(tol);

describe(`pressure test: ${N} restaurants, 10 business models, 6 weeks each`, () => {
  it('weekly P&L matches the answer key for every restaurant and week (all locations)', async () => {
    const { computeWeekData } = await import('@/lib/pnl/week');
    const bad: string[] = [];
    // All restaurants at once: the app under parallel load.
    await Promise.all(orgs.map(async (o) => {
      for (const ws of WEEKS) {
        const w = await time('weekly P&L', () => computeWeekData(o.owner.client as never, o.id, ws, null));
        const e = expectedWeek(o, ws, null);
        const checks: [string, string | null | undefined, Dec | null][] = [['food sales', w.foodSales, e.foodSales], ['food purchases', w.purchases, e.purchases], ['theoretical cost', w.theoreticalCost, e.theoretical], ['actual %', w.actualPct, e.pct]];
        count('weekly P&L figures', checks.length);
        for (const [what, got, want] of checks) if (!close(got, want, what === 'theoretical cost' ? '0.01' : '0.005')) bad.push(`${o.model.label} #${o.seed} ${ws} ${what}: app ${got} vs key ${want?.toFixed(4)}`);
        if ((w.stockOut?.unpriced ?? 0) !== e.unpriced) bad.push(`${o.model.label} #${o.seed} ${ws} unpriced stock out: app ${w.stockOut?.unpriced} vs ${e.unpriced}`);
        if (w.incomplete.length) bad.push(`${o.model.label} #${o.seed} ${ws} incomplete recipes: ${w.incomplete.join(', ')}`);
        if (w.unmatched.length) bad.push(`${o.model.label} #${o.seed} ${ws} unmatched sales: ${w.unmatched.map((u) => u.itemName).join(', ')}`);
      }
    }));
    for (const o of orgs) {
      const all = WEEKS.map((w) => expectedWeek(o, w, null));
      const sales = all.reduce((a, e) => a.plus(e.foodSales), new D(0)), buys = all.reduce((a, e) => a.plus(e.purchases), new D(0)), theo = all.reduce((a, e) => a.plus(e.theoretical), new D(0));
      perOrg.push({ restaurant: `#${o.seed} ${o.model.label}`, locations: o.locs.length, salesLines: o.sales.length, invoiceLines: o.purchases.length, stockOut: o.stockOut.length, foodSales6Weeks: sales.toFixed(2), actualFoodCostPct: buys.dividedBy(sales).times(100).toFixed(1), theoreticalPct: theo.dividedBy(sales).times(100).toFixed(1) });
    }
    expect(orgs.length).toBe(N);
    expect(checked['weekly P&L figures']).toBe(N * WEEKS.length * 4);
    expect(bad).toEqual([]);
  }, 900_000);

  it('per-location P&L adds up and matches the answer key (multi-location restaurants)', async () => {
    const { computeWeekData } = await import('@/lib/pnl/week');
    const bad: string[] = [];
    for (const o of orgs.filter((x) => x.locs.length > 1)) for (const ws of [WEEKS[1], WEEKS[5]]) {
      let sum = new D(0);
      for (let l = 0; l < o.locs.length; l++) {
        const w = await computeWeekData(o.owner.client as never, o.id, ws, o.locs[l]);
        const e = expectedWeek(o, ws, l);
        count('per-location P&L');
        if (!close(w.foodSales, e.foodSales) || !close(w.purchases, e.purchases)) bad.push(`${o.model.label} #${o.seed} ${ws} loc ${l + 1}: sales ${w.foodSales}/${e.foodSales} purchases ${w.purchases}/${e.purchases}`);
        sum = sum.plus(w.foodSales ?? 0);
      }
      const all = expectedWeek(o, ws, null);
      if (!sum.minus(all.foodSales).abs().lessThan('0.005')) bad.push(`${o.model.label} #${o.seed} ${ws}: locations add to ${sum}, whole restaurant ${all.foodSales}`);
    }
    expect(bad).toEqual([]);
  }, 600_000);

  it('Spending “so far” (Nov 1–29) matches the answer key', async () => {
    const { toDateResult } = await import('@/core/periods');
    const { splitStockOut } = await import('@/core/stockout');
    const bad: string[] = [];
    await Promise.all(orgs.map(async (o) => {
      const [from, to] = ['2026-11-01', '2026-11-29'];
      const [{ data: spend }, { data: sold }, { data: out }] = await time('spending to date', () => Promise.all([
        o.owner.client.rpc('spending_by_month', { p_org: o.id, p_from: from, p_to: to }),
        o.owner.client.rpc('sales_by_month', { p_org: o.id, p_from: from, p_to: to }),
        o.owner.client.rpc('stock_out_valued', { p_org: o.id, p_from: from, p_to: to }),
      ]));
      const r = toDateResult({ categoryRows: spend ?? [], salesRows: sold ?? [], stockOutFood: splitStockOut((out ?? []).map((x: { category: string; not_food: boolean; value: string | null }) => ({ category: x.category, notFood: x.not_food, value: x.value }))).food });
      const inNov = (d: string) => d >= from && d <= to;
      const foodSales = o.sales.filter((s) => inNov(s.date) && !s.item.alcohol).reduce((a, s) => a.plus(s.net), new D(0));
      const bought = o.purchases.filter((p) => p.approved && inNov(p.date) && (p.kind === 'product' || p.kind === 'credit') && FOOD.has(p.cat)).reduce((a, p) => a.plus(p.total), new D(0));
      const out2 = o.stockOut.filter((s) => inNov(s.date)).reduce((a, s) => a.plus(stockOutValue(o, s) ?? 0), new D(0));
      count('spending to date');
      if (!close(r.sales?.toFixed(), foodSales) || !close(r.foodCost?.toFixed(), bought.minus(out2))) bad.push(`${o.model.label} #${o.seed}: sales ${r.sales}/${foodSales} food cost ${r.foodCost}/${bought.minus(out2)}`);
    }));
    expect(bad).toEqual([]);
  }, 600_000);

  it('stock going out is valued at the price on its date, and an item never bought stays unpriced', async () => {
    const bad: string[] = [];
    for (const o of orgs.filter((x) => x.model.stockOut)) {
      const { data } = await o.owner.client.rpc('stock_out_valued', { p_org: o.id, p_from: WEEKS[0], p_to: addDays(WEEKS[5], 6) });
      for (const s of o.stockOut) {
        const row = (data ?? []).find((x: { out_date: string; ingredient_id: string }) => x.out_date === s.date && x.ingredient_id === o.ingId[s.ing]);
        const want = stockOutValue(o, s);
        count('stock-out values');
        if (!row || !close(row.value, want)) bad.push(`${o.model.label} #${o.seed} ${s.date} ${s.ing}: app ${row?.value} vs key ${want}`);
      }
    }
    expect(bad).toEqual([]);
  }, 300_000);

  it('weekly recap follows its rules for every restaurant (≤3 leaks, biggest first, price raise ≤ +10%)', async () => {
    const { getRecap } = await import('@/lib/recap/load');
    const bad: string[] = [];
    await Promise.all(orgs.map(async (o) => {
      const r = await time('weekly recap', () => getRecap(o.owner.client as never, o.id, WEEKS[5], o.owner.id));
      const e = expectedWeek(o, WEEKS[5], null);
      if (!r.hasSales) { bad.push(`${o.model.label} #${o.seed}: no recap`); return; }
      count('recaps'); count('recap items', r.items.length);
      if (!close(r.foodSales, e.foodSales)) bad.push(`${o.model.label} #${o.seed}: recap food sales ${r.foodSales} vs ${e.foodSales}`);
      if (r.items.length > 3) bad.push(`${o.model.label} #${o.seed}: ${r.items.length} items`);
      for (let i = 1; i < r.items.length; i++) if (new D(r.items[i].weekly).greaterThan(r.items[i - 1].weekly)) bad.push(`${o.model.label} #${o.seed}: not sorted`);
      for (const it of r.items) {
        if (!new D(it.weekly).greaterThan(0)) bad.push(`${o.model.label} #${o.seed}: non-positive item ${it.title}`);
        const m = /^Raise (.+) from \$([\d,.]+) to \$([\d,.]+)$/.exec(it.title);
        if (m) {
          const [from, to] = [new D(m[2].replace(/,/g, '')), new D(m[3].replace(/,/g, ''))];
          if (!to.greaterThan(from) || to.greaterThan(from.times('1.10'))) bad.push(`${o.model.label} #${o.seed}: raise ${from} → ${to}`);
          const item = o.model.items.find((x) => x.name === m[1]);
          if (!item || item.alcohol) bad.push(`${o.model.label} #${o.seed}: suggested a raise for ${m[1]}`);
        }
      }
    }));
    expect(bad).toEqual([]);
  }, 600_000);

  it('restaurants never see each other’s data', async () => {
    const bad: string[] = [];
    for (let i = 0; i < orgs.length; i++) {
      const me = orgs[i], other = orgs[(i + 1) % orgs.length];
      if (me === other) continue;
      for (const table of ['invoices', 'invoice_lines', 'sales_lines', 'ingredients', 'recipes', 'menu_items', 'stock_out', 'pnl_weeks', 'weekly_recaps', 'subscriptions'] as const) {
        const { data } = await me.owner.client.from(table).select('org_id').eq('org_id', other.id).limit(1);
        count('isolation probes');
        if (data?.length) bad.push(`${me.model.label} #${me.seed} can read ${table} of #${other.seed}`);
      }
      const { data: v } = await me.owner.client.rpc('stock_out_valued', { p_org: other.id, p_from: WEEKS[0], p_to: addDays(WEEKS[5], 6) });
      if (v?.length) bad.push(`${me.model.label} #${me.seed} can value #${other.seed}'s stock out`);
    }
    expect(bad).toEqual([]);
  }, 300_000);

  it.runIf(PAGES)('every main page renders for each owner (no errors)', async () => {
    const pages = ['/', '/invoices', '/invoices/out', '/ingredients', '/recipes', '/menu', '/sales', '/sales/connect', '/pnl', `/pnl?week=${WEEKS[5]}`, '/spending', '/equipment', '/team', '/account', '/billing', '/advisor', '/locations', '/setup'];
    const bad: string[] = [];
    for (const o of orgs) {
      const jar = new Map<string, string>();
      const ssr = createServerClient(env.url, env.pub, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (c) => c.forEach(({ name, value }) => jar.set(name, value)) } });
      const { error } = await ssr.auth.signInWithPassword({ email: o.owner.email, password: o.owner.password });
      if (error) { bad.push(`${o.model.label} #${o.seed}: sign-in ${error.message}`); continue; }
      jar.set('mv_org', o.id);
      const cookie = [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
      const firstInvoice = (await o.owner.client.from('invoices').select('id').eq('org_id', o.id).eq('status', 'approved').limit(1).single()).data?.id;
      for (const p of [...pages, ...(firstInvoice ? [`/invoices/${firstInvoice}`] : [])]) {
        const res = await time('page', () => fetch(`${APP}${p}`, { headers: { cookie }, redirect: 'manual' }));
        const html = res.status === 200 ? await res.text() : '';
        count('pages rendered');
        if (res.status !== 200) bad.push(`${o.model.label} #${o.seed} ${p}: HTTP ${res.status} ${res.headers.get('location') ?? ''}`);
        else if (/This page didn.t load|Something went wrong|Application error/.test(html)) bad.push(`${o.model.label} #${o.seed} ${p}: error page`);
      }
    }
    expect(bad).toEqual([]);
  }, 1_800_000);
});

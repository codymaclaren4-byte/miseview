'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAllData } from '@/lib/supabase/paging';
import { keyOf } from '@/core/matching';
import { parseAmount } from '@/core/decimal';
import { compareMenu, squareCatalogToMenu, type MenuRow, type PosMenuItem } from '@/core/menu-import';
import { toastMenuToItems } from '@/core/toast';
import { listCatalog, squareConfig } from '@/lib/pos/square';
import { toastMenus } from '@/lib/pos/toast';
import { accessToken, toastSession } from '@/lib/pos/sync';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const MENU_ROLES = new Set(['owner', 'manager', 'chef']);

async function editor() {
  const ws = await requireWorkspace();
  return MENU_ROLES.has(ws.org.role) ? ws : null;
}

async function compareWithMenu(orgId: string, items: PosMenuItem[]): Promise<MenuRow[]> {
  const supabase = await createClient();
  const [{ data: menu }, { data: aliases }] = await Promise.all([
    fetchAllData((a, b) => supabase.from('menu_items').select('id, name_key, price').eq('org_id', orgId).order('id').range(a, b)),
    fetchAllData((a, b) => adminClient().from('menu_item_aliases').select('alias_key, menu_item_id').eq('org_id', orgId).order('alias_key').range(a, b)),
  ]);
  return compareMenu(items, (menu ?? []).map((m) => ({ ...m, price: m.price as string | number | null })), aliases ?? []);
}

/** Reads the connected POS's menu (Square item library / Toast menus) and compares it with the MiseView menu. Nothing is saved. */
export async function previewPosMenu(provider: 'square' | 'toast'): Promise<Result<{ rows: MenuRow[] }>> {
  const ws = await editor();
  if (!ws) return { ok: false, error: 'Only owners, managers and chefs can import the menu.' };
  if (provider !== 'square' && provider !== 'toast') return { ok: false, error: 'Unknown POS.' };
  const label = provider === 'toast' ? 'Toast' : 'Square';
  const { data: conn } = await adminClient().from('pos_connections').select('id, status').eq('org_id', ws.org.id).eq('provider', provider).maybeSingle();
  if (!conn || conn.status !== 'active') return { ok: false, error: `Connect ${label} first (Sales → Connect your POS).` };
  try {
    let items: PosMenuItem[];
    if (provider === 'square') {
      const cfg = squareConfig();
      if (!cfg) return { ok: false, error: 'Square isn’t available on this MiseView server yet.' };
      items = squareCatalogToMenu((await listCatalog(cfg, await accessToken(cfg, conn.id))) as never[]);
    } else {
      const { data: links } = await adminClient().from('pos_location_links').select('external_location_id').eq('connection_id', conn.id);
      if (!links?.length) return { ok: false, error: 'Enter a Toast location ID on the Connect page first.' };
      const { creds, token } = await toastSession(conn.id);
      const merged = new Map<string, PosMenuItem>();
      for (const l of links) for (const it of toastMenuToItems(await toastMenus(creds.host, token, l.external_location_id))) {
        const prev = merged.get(it.key);
        if (!prev) merged.set(it.key, it); else if (prev.price !== it.price) prev.priceVaries = true;
      }
      items = [...merged.values()];
    }
    if (!items.length) return { ok: false, error: `Your ${label} menu is empty.` };
    return { ok: true, rows: await compareWithMenu(ws.org.id, items) };
  } catch (e) {
    console.error(`${provider} menu read failed`, e instanceof Error ? e.message : '');
    return { ok: false, error: `Couldn’t read your ${label} menu. Please try again.` };
  }
}

const ItemSchema = z.object({
  key: z.string().min(1).max(200), name: z.string().trim().min(1).max(160),
  price: z.string().max(12).nullable(), category: z.string().max(60).nullable(), alcohol: z.boolean(), priceVaries: z.boolean(),
});

/** Compares items read from an uploaded menu export (parsed in the browser) with the MiseView menu. */
export async function previewMenuFile(items: PosMenuItem[]): Promise<Result<{ rows: MenuRow[] }>> {
  const ws = await editor();
  if (!ws) return { ok: false, error: 'Only owners, managers and chefs can import the menu.' };
  const p = z.array(ItemSchema).min(1, 'No menu items were found in this file.').max(3000, 'That’s more than 3,000 items. Export one menu at a time.').safeParse(items);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the file.' };
  // Keys are recomputed here; the browser's are not trusted.
  const clean = p.data.map((i) => ({ ...i, key: keyOf(i.name), price: i.price && parseAmount(i.price)?.greaterThanOrEqualTo(0) ? parseAmount(i.price)!.toFixed(2) : null })).filter((i) => i.key);
  return { ok: true, rows: await compareWithMenu(ws.org.id, clean) };
}

const ApplySchema = z.object({
  add: z.array(z.object({ name: z.string().trim().min(1).max(160), price: z.string().max(12).nullable(), category: z.string().trim().max(60).nullable(), alcohol: z.boolean() })).max(3000),
  prices: z.array(z.object({ id: z.uuid(), price: z.string().max(12) })).max(3000),
  source: z.enum(['square', 'toast', 'file']).default('file'),
});

/** Adds the chosen new items (no parts yet: they show "Nothing added yet" until parts are added) and updates prices. */
export async function applyMenuImport(input: z.input<typeof ApplySchema>): Promise<Result<{ added: number; updated: number; matchedSales: number }>> {
  const ws = await editor();
  if (!ws) return { ok: false, error: 'Only owners, managers and chefs can import the menu.' };
  const p = ApplySchema.safeParse(input);
  if (!p.success) return { ok: false, error: 'Check the selection.' };
  const money = (s: string | null) => { const d = s ? parseAmount(s.replace(/^\$/, '')) : null; return d && d.greaterThanOrEqualTo(0) && d.lessThan(100000) ? d.toFixed(2) : null; };
  const supabase = await createClient();

  const seen = new Set<string>();
  const rows = p.data.add.map((a) => ({ org_id: ws.org.id, name: a.name, name_key: keyOf(a.name).slice(0, 160), price: money(a.price) as unknown as number | null, category: a.category || null, sales_category: a.alcohol ? 'alcohol' : 'food', active: true, source: p.data.source }))
    .filter((r) => r.name_key && !seen.has(r.name_key) && seen.add(r.name_key));
  let added = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const { data, error } = await supabase.from('menu_items').upsert(rows.slice(i, i + 500), { onConflict: 'org_id,name_key', ignoreDuplicates: true }).select('id');
    if (error) { console.error('menu import insert failed', error.code); return { ok: false, error: added ? `Added ${added} items, then something went wrong. Please try again for the rest.` : 'Could not add the menu items.' }; }
    added += data?.length ?? 0;
  }
  let updated = 0;
  for (const u of p.data.prices) {
    const price = money(u.price);
    if (price === null) continue;
    const { data } = await supabase.from('menu_items').update({ price: price as unknown as number }).eq('id', u.id).eq('org_id', ws.org.id).select('id');
    updated += data?.length ?? 0;
  }
  // Sales already imported under these exact names now count for the new menu items.
  let matchedSales = 0;
  const keys = rows.map((r) => r.name_key);
  if (keys.length) {
    const db = adminClient();
    const created: { id: string; name_key: string }[] = [];
    for (let i = 0; i < keys.length; i += 200) {
      const { data } = await db.from('menu_items').select('id, name_key').eq('org_id', ws.org.id).in('name_key', keys.slice(i, i + 200));
      created.push(...(data ?? []));
    }
    for (const m of created) {
      const { data } = await db.from('sales_lines').update({ menu_item_id: m.id, matched_at: new Date().toISOString() }).eq('org_id', ws.org.id).eq('item_key', m.name_key).is('menu_item_id', null).select('id');
      matchedSales += data?.length ?? 0;
    }
  }
  if (added) await adminClient().from('pos_connections').update({ menu_synced_at: null }).eq('org_id', ws.org.id); // recount "new on Square" next sync
  revalidatePath('/menu'); revalidatePath('/sales'); revalidatePath('/pnl');
  return { ok: true, added, updated, matchedSales };
}

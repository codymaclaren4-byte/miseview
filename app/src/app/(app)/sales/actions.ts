'use server';

import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAllData } from '@/lib/supabase/paging';
import { requireWorkspace } from '@/lib/workspace';
import { Decimal } from '@/core/decimal';
import { extractSales, itemKeyOf, parseCsv, parseSaleDate, regionDateOrder, type Mapping } from '@/core/csv';
import { weekStart } from '@/core/costing';
import { dbNum } from '@/lib/supabase/numeric';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; overlap?: boolean };
const uuid = z.uuid();
// 4 MB: the file travels as text inside the request, and hosting caps a request at about 6 MB.
const MAX_BYTES = 4 * 1024 * 1024;
const col = z.number().int().min(0).max(500).nullable();

const ImportSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  text: z.string().min(1).max(MAX_BYTES),
  locationId: uuid,
  mapping: z.object({ date: col, item: col, quantity: col, net_sales: col, headerRow: z.number().int().min(0).max(50) }),
  periodStart: z.string().optional().default(''),
  periodEnd: z.string().optional().default(''),
  dateOrder: z.enum(['mdy', 'dmy']).optional(),
  replace: z.boolean().optional().default(false),
});
export type ImportInput = z.input<typeof ImportSchema>;

export async function importSales(input: ImportInput): Promise<Result<{ importId: string; rows: number; skipped: number }>> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') return { ok: false, error: 'Only owners and managers can import sales.' };
  const p = ImportSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the import.' };
  const { text, mapping, fileName, locationId } = p.data;
  if (mapping.item === null || mapping.quantity === null || mapping.net_sales === null) {
    return { ok: false, error: 'Choose which columns hold the item name, quantity and net sales.' };
  }
  const supabase = await createClient();
  const [{ data: loc }, { data: org }] = await Promise.all([
    supabase.from('locations').select('id, active').eq('id', locationId).eq('org_id', ws.org.id).maybeSingle(),
    supabase.from('organizations').select('week_starts_on, timezone').eq('id', ws.org.id).single(),
  ]);
  if (!loc) return { ok: false, error: 'Choose a location.' };
  if (!loc.active) return { ok: false, error: 'This location is closed. The owner can reopen it under Locations.' };

  // Dates: the order confirmed on screen (or the region's usual one); zoned timestamps go to the restaurant's local day.
  const parsed = extractSales(parseCsv(text), mapping as Mapping, { order: p.data.dateOrder ?? regionDateOrder(org?.timezone), timeZone: org?.timezone });
  if (!parsed.rows.length) return { ok: false, error: 'No sales rows could be read with these columns.' };

  // Without a date column the export must cover one P&L week (so sales land in the right week).
  let periodStart: string;
  let periodEnd: string;
  if (mapping.date === null) {
    const s = parseSaleDate(p.data.periodStart);
    const e = parseSaleDate(p.data.periodEnd);
    if (!s || !e || e < s) return { ok: false, error: 'This file has no date column. Enter the first and last day it covers.' };
    const ws0 = org?.week_starts_on ?? 1;
    if (weekStart(s, ws0) !== weekStart(e, ws0)) {
      return { ok: false, error: 'A file without dates must cover a single week. Export one week at a time, or export with a date column (daily item sales).' };
    }
    periodStart = s; periodEnd = e;
  } else {
    periodStart = parsed.dateRange!.from; periodEnd = parsed.dateRange!.to;
  }

  // Combine identical item rows per day; map item names to menu items (remembered aliases or exact names).
  const agg = new Map<string, { date: string; item: string; key: string; qty: Decimal; net: Decimal }>();
  for (const r of parsed.rows) {
    const date = r.date ?? periodStart;
    const key = itemKeyOf(r.item);
    const k = `${date}|${key}`;
    const a = agg.get(k) ?? { date, item: r.item, key, qty: new Decimal(0), net: new Decimal(0) };
    a.qty = a.qty.plus(r.quantity); a.net = a.net.plus(r.netSales);
    agg.set(k, a);
  }
  // Already imported for these days at this location? Importing again would count those sales twice.
  const { data: overlapping } = await supabase.from('sales_imports').select('id, file_name, period_start, period_end, source')
    .eq('org_id', ws.org.id).eq('location_id', locationId).neq('source', 'event').lte('period_start', periodEnd).gte('period_end', periodStart); // event invoices are separate revenue
  if (overlapping?.length) {
    const files = overlapping.filter((o) => o.source === 'file').map((o) => `“${o.file_name}” (${o.period_start} to ${o.period_end})`);
    const synced = overlapping.filter((o) => o.source !== 'file').length;
    const list = [...files, ...(synced ? [`Square sync (${synced} day${synced === 1 ? '' : 's'})`] : [])].join(', ');
    if (!p.data.replace) {
      return { ok: false, overlap: true, error: `Sales for some of these days are already imported for this location: ${list}. Importing again would count them twice.` };
    }
    const outside = overlapping.filter((o) => o.period_start < periodStart || o.period_end > periodEnd);
    if (outside.length) {
      return { ok: false, error: `An earlier import also covers days outside this file (${outside.map((o) => `${o.period_start} to ${o.period_end}`).join(', ')}). Delete it on the Sales page first, then import again.` };
    }
  }

  const keys = [...new Set([...agg.values()].map((a) => a.key))];
  // Remembered POS names, looked up in chunks (a single huge lookup could fail and silently match nothing).
  const aliases: { alias_key: string; menu_item_id: string }[] = [];
  for (let i = 0; i < keys.length; i += 150) {
    const { data, error: aErr } = await supabase.from('menu_item_aliases').select('alias_key, menu_item_id').eq('org_id', ws.org.id).in('alias_key', keys.slice(i, i + 150));
    if (aErr) return { ok: false, error: 'Could not look up your matched items. Nothing was imported; please try again.' };
    aliases.push(...(data ?? []));
  }
  const [{ data: menu }] = await Promise.all([
    fetchAllData((a, b) => supabase.from('menu_items').select('id, name_key').eq('org_id', ws.org.id).order('id').range(a, b)),
  ]);
  const byAlias = new Map(aliases.map((a) => [a.alias_key, a.menu_item_id]));
  const byName = new Map((menu ?? []).map((m) => [m.name_key, m.id]));

  const sha = createHash('sha256').update(text).digest('hex');
  const user = await getUserClaims();
  const db = adminClient();
  const { data: imp, error } = await db.from('sales_imports').insert({
    org_id: ws.org.id, location_id: locationId, file_name: fileName, file_sha256: sha, mapping: mapping as unknown as never,
    period_start: periodStart, period_end: periodEnd, row_count: agg.size, net_sales: dbNum(parsed.totalNet, 2) as number, created_by: user?.id ?? null,
  }).select('id').single();
  if (error || !imp) {
    return { ok: false, error: error?.code === '23505' ? 'This exact file was already imported.' : 'Could not save the import.' };
  }
  const lines = [...agg.values()].map((a) => ({
    org_id: ws.org.id, import_id: imp.id, location_id: locationId, sale_date: a.date, item_name: a.item, item_key: a.key,
    menu_item_id: byAlias.get(a.key) ?? byName.get(a.key) ?? null,
    quantity: dbNum(a.qty, 3) as number, net_sales: dbNum(a.net, 2) as number,
  }));
  for (let i = 0; i < lines.length; i += 500) {
    const { error: lineErr } = await db.from('sales_lines').insert(lines.slice(i, i + 500));
    if (lineErr) {
      await db.from('sales_imports').delete().eq('id', imp.id); // all or nothing
      return { ok: false, error: 'Could not save the sales rows. Nothing was imported.' };
    }
  }
  // Replacing: the earlier imports for these days go only after the new one is fully saved.
  if (overlapping?.length && p.data.replace) await db.from('sales_imports').delete().in('id', overlapping.map((o) => o.id)).eq('org_id', ws.org.id);
  // A POS sync running right now can't slip a day in under this file (same per-location lock as the sync's day writes).
  await db.rpc('drop_pos_days', { p_org: ws.org.id, p_location: locationId, p_from: periodStart, p_to: periodEnd });
  revalidatePath('/sales');
  revalidatePath('/pnl');
  return { ok: true, importId: imp.id, rows: lines.length, skipped: parsed.skipped.length };
}

/** Map a POS item name to a menu item for all past and future imports. */
export async function mapSalesItem(itemKey: string, menuItemId: string | null): Promise<Result> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') return { ok: false, error: 'Only owners and managers can map sales items.' };
  if (!itemKey || itemKey.length > 200 || (menuItemId !== null && !uuid.safeParse(menuItemId).success)) return { ok: false, error: 'Invalid item.' };
  const supabase = await createClient();
  if (menuItemId) {
    const { error } = await supabase.from('menu_item_aliases').upsert({ org_id: ws.org.id, alias_key: itemKey, menu_item_id: menuItemId }, { onConflict: 'org_id,alias_key' });
    if (error) return { ok: false, error: 'Could not save the mapping.' };
  } else {
    await supabase.from('menu_item_aliases').delete().eq('org_id', ws.org.id).eq('alias_key', itemKey);
  }
  // matched_at tells frozen weeks there's newer data to recalculate with.
  const { error } = await supabase.from('sales_lines').update({ menu_item_id: menuItemId, matched_at: new Date().toISOString() }).eq('org_id', ws.org.id).eq('item_key', itemKey);
  if (error) return { ok: false, error: 'Could not update past sales.' };
  if (menuItemId) await supabase.from('sales_item_settings').delete().eq('org_id', ws.org.id).eq('item_key', itemKey);
  revalidatePath('/sales');
  revalidatePath('/pnl');
  return { ok: true };
}

export async function deleteSalesImport(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Import not found.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('sales_imports').delete().eq('id', id).select('id, org_id, location_id, period_start, source');
  if (error || !data?.length) return { ok: false, error: 'Could not delete this import.' };
  // Days a deleted file covered come back from the connected POS on its next sync.
  const d = data[0];
  if (d.source === 'file') {
    const db = adminClient();
    const { data: link } = await db.from('pos_location_links').select('connection_id, pos_connections(resync_from)').eq('org_id', d.org_id).eq('location_id', d.location_id).maybeSingle();
    if (link) {
      const cur = (link.pos_connections as unknown as { resync_from: string | null } | null)?.resync_from;
      if (!cur || d.period_start < cur) await db.from('pos_connections').update({ resync_from: d.period_start, last_sync_at: null }).eq('id', link.connection_id);
    }
  }
  revalidatePath('/sales');
  revalidatePath('/pnl');
  return { ok: true };
}

/**
 * Marks a POS item that isn't a menu dish: bar drinks ('alcohol') or not sales at all ('not_sales': gift cards,
 * merchandise, service charges, tips). Neither counts in food sales. null clears the mark.
 */
export async function setSalesItemCategory(itemKey: string, category: 'alcohol' | 'not_sales' | null): Promise<Result> {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') return { ok: false, error: 'Only owners and managers can do this.' };
  if (!itemKey || itemKey.length > 200 || (category !== null && category !== 'alcohol' && category !== 'not_sales')) return { ok: false, error: 'Invalid item.' };
  const supabase = await createClient();
  const { error } = category
    ? await supabase.from('sales_item_settings').upsert({ org_id: ws.org.id, item_key: itemKey, category }, { onConflict: 'org_id,item_key' })
    : await supabase.from('sales_item_settings').delete().eq('org_id', ws.org.id).eq('item_key', itemKey);
  if (error) return { ok: false, error: 'Could not save that.' };
  await supabase.from('sales_lines').update({ matched_at: new Date().toISOString() }).eq('org_id', ws.org.id).eq('item_key', itemKey).is('menu_item_id', null);
  revalidatePath('/sales');
  revalidatePath('/pnl');
  return { ok: true };
}

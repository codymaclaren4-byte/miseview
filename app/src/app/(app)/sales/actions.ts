'use server';

import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAllData } from '@/lib/supabase/paging';
import { requireWorkspace } from '@/lib/workspace';
import { Decimal } from '@/core/decimal';
import { extractSales, itemKeyOf, parseCsv, parseSaleDate, type Mapping } from '@/core/csv';
import { weekStart } from '@/core/costing';
import { dbNum } from '@/lib/supabase/numeric';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const uuid = z.uuid();
const MAX_BYTES = 5 * 1024 * 1024;
const col = z.number().int().min(0).max(500).nullable();

const ImportSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  text: z.string().min(1).max(MAX_BYTES),
  locationId: uuid,
  mapping: z.object({ date: col, item: col, quantity: col, net_sales: col, headerRow: z.number().int().min(0).max(50) }),
  periodStart: z.string().optional().default(''),
  periodEnd: z.string().optional().default(''),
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
    supabase.from('locations').select('id').eq('id', locationId).eq('org_id', ws.org.id).maybeSingle(),
    supabase.from('organizations').select('week_starts_on').eq('id', ws.org.id).single(),
  ]);
  if (!loc) return { ok: false, error: 'Choose a location.' };

  const parsed = extractSales(parseCsv(text), mapping as Mapping);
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
  const keys = [...new Set([...agg.values()].map((a) => a.key))];
  const [{ data: aliases }, { data: menu }] = await Promise.all([
    supabase.from('menu_item_aliases').select('alias_key, menu_item_id').eq('org_id', ws.org.id).in('alias_key', keys),
    fetchAllData((a, b) => supabase.from('menu_items').select('id, name_key').eq('org_id', ws.org.id).order('id').range(a, b)),
  ]);
  const byAlias = new Map((aliases ?? []).map((a) => [a.alias_key, a.menu_item_id]));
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
  const { error } = await supabase.from('sales_lines').update({ menu_item_id: menuItemId }).eq('org_id', ws.org.id).eq('item_key', itemKey);
  if (error) return { ok: false, error: 'Could not update past sales.' };
  revalidatePath('/sales');
  revalidatePath('/pnl');
  return { ok: true };
}

export async function deleteSalesImport(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Import not found.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('sales_imports').delete().eq('id', id).select('id');
  if (error || !data?.length) return { ok: false, error: 'Could not delete this import.' };
  revalidatePath('/sales');
  revalidatePath('/pnl');
  return { ok: true };
}

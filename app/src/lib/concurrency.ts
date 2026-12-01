import 'server-only';
// "Last save wins" protection: an edit made from an older copy is refused instead of silently overwriting
// someone else's newer change. Forms send the updated_at they loaded; actions compare before saving.
import type { SupabaseClient } from '@supabase/supabase-js';

export const CONFLICT = 'Someone else changed this while you were editing, so your change wasn’t saved (nothing was overwritten). Reload the page to see their version, then make your change again.';

export async function changedSince(supabase: SupabaseClient, table: 'recipes' | 'menu_items' | 'invoice_lines', id: string, loadedAt: string | null | undefined): Promise<boolean> {
  if (!loadedAt || Number.isNaN(Date.parse(loadedAt))) return false;
  const { data } = await supabase.from(table).select('updated_at').eq('id', id).maybeSingle();
  return !!data?.updated_at && Date.parse(data.updated_at as string) > Date.parse(loadedAt);
}

export async function updatedAt(supabase: SupabaseClient, table: 'recipes' | 'menu_items' | 'invoice_lines', id: string): Promise<string | null> {
  const { data } = await supabase.from(table).select('updated_at').eq('id', id).maybeSingle();
  return (data?.updated_at as string | undefined) ?? null;
}

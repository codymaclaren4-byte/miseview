'use server';

import { kickQueue as startReading } from '@/lib/queue/kick';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import { adminClient } from '@/lib/supabase/admin';
import { requireWorkspace } from '@/lib/workspace';
import { isAllowedType } from '@/lib/invoices/files';
import { drainRecipeImports, registerImportFile } from '@/lib/recipes/import';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const uuid = z.uuid();

export async function startImport(fileName: string, contentType: string, batchId: string): Promise<Result<{ importId: string; orgId: string }>> {
  const ws = await requireWorkspace();
  const user = await getUserClaims();
  if (!user || !isAllowedType(contentType) || !uuid.safeParse(batchId).success) return { ok: false, error: 'Unsupported file.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('recipe_imports')
    .insert({ org_id: ws.org.id, created_by: user.id, status: 'uploading', file_name: fileName.slice(0, 200), content_type: contentType, batch_id: batchId })
    .select('id').single();
  if (error || !data) return { ok: false, error: error?.code === '42501' ? 'You don’t have permission to import recipes.' : 'Could not start the upload.' };
  return { ok: true, importId: data.id, orgId: ws.org.id };
}

export async function submitImport(importId: string): Promise<Result> {
  const user = await getUserClaims();
  if (!user || !uuid.safeParse(importId).success) return { ok: false, error: 'Upload not found.' };
  const supabase = await createClient();
  const { data: imp } = await supabase.from('recipe_imports').select('id, org_id, status, created_by').eq('id', importId).maybeSingle();
  if (!imp || imp.created_by !== user.id || imp.status !== 'uploading') return { ok: false, error: 'This upload can’t be submitted.' };
  try {
    await registerImportFile(imp.id, imp.org_id);
  } catch (err) {
    await adminClient().from('recipe_imports').update({ status: 'failed', error: (err as Error).message.slice(0, 500) }).eq('id', imp.id).eq('status', 'uploading');
    return { ok: false, error: (err as Error).message };
  }
  return { ok: true };
}

export async function kickRecipeImports(): Promise<void> {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') return;
  startReading(() => drainRecipeImports(ws.org.id));
  revalidatePath('/recipes/import');
}

export async function retryImport(importId: string): Promise<Result> {
  if (!uuid.safeParse(importId).success) return { ok: false, error: 'Not found.' };
  const supabase = await createClient();
  const { data: imp } = await supabase.from('recipe_imports').select('id, org_id, status').eq('id', importId).maybeSingle();
  if (!imp || imp.status !== 'failed') return { ok: false, error: 'Only failed files can be retried.' };
  const { data: files } = await adminClient().storage.from('imports').list(`${imp.org_id}/${imp.id}`, { limit: 5 });
  if (!files?.length) return { ok: false, error: 'The file wasn’t saved. Please upload it again.' };
  await adminClient().from('recipe_imports').update({ status: 'queued', attempts: 0, error: null, next_attempt_at: null }).eq('id', imp.id).eq('status', 'failed');
  startReading(() => drainRecipeImports(imp.org_id));
  revalidatePath('/recipes/import');
  return { ok: true };
}

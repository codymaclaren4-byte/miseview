import 'server-only';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAllData } from '@/lib/supabase/paging';
import { MAX_FILE_BYTES, TYPE_BY_EXT, signatureMatches } from '@/lib/invoices/files';
import { countPdfPages } from '@/lib/invoices/process';
import { prepareForReading } from '@/lib/invoices/prepare';
import { ExtractionError, NotConfiguredError } from '@/lib/invoices/extract';
import { keyOf } from '@/core/matching';
import { parseQuantity } from '@/core/quantity';
import { extractRecipes, RECIPE_AI, type RecipeDoc } from './extract';
import { reserveAi, settleAi } from '@/lib/ai/allowance';

const BUCKET = 'imports';
const MAX_CONCURRENT = 2;
const MAX_ATTEMPTS = 5;
let running = 0;
const waiters: (() => void)[] = [];
async function withSlot<T>(fn: () => Promise<T>) {
  if (running >= MAX_CONCURRENT) await new Promise<void>((r) => waiters.push(r));
  running++;
  try { return await fn(); } finally { running--; waiters.shift()?.(); }
}

/** Verify the uploaded file and queue the import. Caller has checked the user owns it. */
export async function registerImportFile(importId: string, orgId: string) {
  const db = adminClient();
  const { data: objects } = await db.storage.from(BUCKET).list(`${orgId}/${importId}`, { limit: 5 });
  const obj = (objects ?? []).find((o) => /^0\.(jpg|jpeg|png|webp|pdf)$/.test(o.name));
  if (!obj) throw new Error('No file was uploaded.');
  const type = TYPE_BY_EXT[obj.name.split('.')[1]];
  const { data: blob } = await db.storage.from(BUCKET).download(`${orgId}/${importId}/${obj.name}`);
  if (!blob) throw new Error('Could not read the uploaded file.');
  const buf = Buffer.from(await blob.arrayBuffer());
  if (!buf.length || buf.length > MAX_FILE_BYTES) throw new Error('Files must be under 10 MB.');
  if (!signatureMatches(type, buf.subarray(0, 12))) throw new Error('That file isn’t a valid photo or PDF.');
  const pages = type === 'application/pdf' ? await countPdfPages(buf) : 1;
  if (pages > 40) throw new Error('A file can have at most 40 pages. Split larger binders.');
  const { data } = await db.from('recipe_imports').update({ status: 'queued', page_count: pages, content_type: type })
    .eq('id', importId).eq('status', 'uploading').select('id');
  if (!data?.length) throw new Error('This file was already submitted.');
}

export async function drainRecipeImports(orgId: string, limit = 30, claimUntil?: number): Promise<number> {
  const db = adminClient();
  // Longer than the longest read (2 tries x 280 s); stuck imports give up after the maximum attempts.
  const stale = new Date(Date.now() - 20 * 60_000).toISOString();
  await db.from('recipe_imports').update({ status: 'failed', processing_started_at: null, error: 'Reading kept getting interrupted. Press “Try again”.' })
    .eq('org_id', orgId).eq('status', 'processing').lt('processing_started_at', stale).gte('attempts', MAX_ATTEMPTS);
  await db.from('recipe_imports').update({ status: 'queued', processing_started_at: null })
    .eq('org_id', orgId).eq('status', 'processing').lt('processing_started_at', stale).lt('attempts', MAX_ATTEMPTS);
  const now = new Date().toISOString();
  const { data: due } = await db.from('recipe_imports').select('id').eq('org_id', orgId).eq('status', 'queued')
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${now}`).order('created_at').limit(limit);
  let started = 0;
  await Promise.all((due ?? []).map((d) => withSlot(async () => {
    if (claimUntil && Date.now() > claimUntil) return;
    started++;
    await processImport(d.id);
  })));
  return started;
}

async function processImport(importId: string) {
  const db = adminClient();
  const { data: cur } = await db.from('recipe_imports').select('attempts').eq('id', importId).maybeSingle();
  if (!cur) return;
  const attempt = cur.attempts + 1;
  const claimedAt = new Date().toISOString();
  const { data: imp } = await db.from('recipe_imports')
    .update({ status: 'processing', attempts: attempt, processing_started_at: claimedAt, error: null, next_attempt_at: null })
    .eq('id', importId).eq('status', 'queued').eq('attempts', cur.attempts).select('id, org_id, page_count, content_type, created_by').maybeSingle();
  if (!imp) return;
  const fail = (msg: string) => db.from('recipe_imports').update({ status: 'failed', error: msg.slice(0, 500), processing_started_at: null }).eq('id', importId);

  try {
    // Reserve the pages before reading (atomic; parallel imports can't overshoot the monthly allowance).
    const reservation = await reserveAi(imp.org_id, 'recipe', imp.page_count ?? 1);
    if ('error' in reservation) return fail(reservation.error);

    const { data: objects } = await db.storage.from(BUCKET).list(`${imp.org_id}/${importId}`, { limit: 5 });
    const obj = (objects ?? []).find((o) => /^0\./.test(o.name));
    const { data: blob } = obj ? await db.storage.from(BUCKET).download(`${imp.org_id}/${importId}/${obj.name}`) : { data: null };
    if (!blob) return fail('The file is missing. Please upload it again.');
    const file = await prepareForReading({ contentType: imp.content_type!, data: Buffer.from(await blob.arrayBuffer()) });

    let result;
    try {
      result = await extractRecipes(file);
    } catch (err) {
      if (err instanceof NotConfiguredError) { await db.from('ai_usage').delete().eq('id', reservation.id); return fail('Recipe reading isn’t switched on yet. Your file is saved; try again later.'); }
      const usage = err instanceof ExtractionError ? err.usage : undefined;
      const status = (err as { status?: number })?.status;
      if (usage) await settleAi(reservation.id, { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens }, RECIPE_AI.model, RECIPE_AI.inputUsdPerMTok, RECIPE_AI.outputUsdPerMTok);
      else if (status === 429 || status === 529) await db.from('ai_usage').delete().eq('id', reservation.id); // refused before any work
      const transient = status === 429 || status === 529 || (typeof status === 'number' && status >= 500) || /timeout|ECONNRESET|fetch failed/i.test((err as Error)?.message ?? '');
      if (transient && attempt < MAX_ATTEMPTS) {
        const next = new Date(Date.now() + Math.min(600, 20 * 2 ** (attempt - 1)) * 1000).toISOString();
        await db.from('recipe_imports').update({ status: 'queued', next_attempt_at: next, processing_started_at: null }).eq('id', importId);
        return;
      }
      return fail(err instanceof ExtractionError ? err.message : 'We couldn’t read this file. Try a clearer photo or the original PDF.');
    }
    await settleAi(reservation.id, { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens }, result.model, RECIPE_AI.inputUsdPerMTok, RECIPE_AI.outputUsdPerMTok);
    // Save only if this read still owns the import (a stuck read may have been restarted meanwhile).
    const { data: still } = await db.from('recipe_imports').select('status, processing_started_at').eq('id', importId).maybeSingle();
    if (!still || still.status !== 'processing' || !still.processing_started_at || Date.parse(still.processing_started_at) !== Date.parse(claimedAt)) return;
    if (!result.doc.is_recipe_document || !result.doc.recipes.length) return fail('No recipes were found in this file.');
    const count = await saveDrafts(imp.org_id, importId, imp.created_by, result.doc);
    if (count === 0) return fail('Recipes were found but couldn’t be saved. Please try again or contact support.');
    await db.from('recipe_imports').update({
      status: 'done', recipe_count: count, processing_started_at: null,
      error: count < result.doc.recipes.length ? `${result.doc.recipes.length - count} of ${result.doc.recipes.length} recipes couldn’t be saved.` : null,
    }).eq('id', importId);
  } catch (err) {
    console.error('recipe import failed', importId, (err as Error)?.message);
    await fail('Something went wrong while reading this file. Please try again.');
  }
}



/** Saves each recipe as a draft. Ingredient lines link only to an existing ingredient with the same name. */
async function saveDrafts(orgId: string, importId: string, createdBy: string | null, doc: RecipeDoc) {
  const db = adminClient();
  const [{ data: ings }, { data: existing }] = await Promise.all([
    fetchAllData((a, b) => db.from('ingredients').select('id, name_key').eq('org_id', orgId).order('id').range(a, b)),
    fetchAllData((a, b) => db.from('recipes').select('id, name_key, is_prep, is_plate').eq('org_id', orgId).order('id').range(a, b)),
  ]);
  const ingByKey = new Map((ings ?? []).map((i) => [i.name_key, i.id]));
  const taken = new Set((existing ?? []).map((r) => r.name_key));
  // Sub-recipe lines link to prep recipes in this file, or ones the restaurant already has ("Burger sauce").
  const nameToId = new Map<string, string>((existing ?? []).filter((r) => r.is_prep && !r.is_plate).map((r) => [r.name_key, r.id]));
  let saved = 0;

  // Prep recipes first so dishes can link to them.
  const ordered = [...doc.recipes].sort((a, b) => Number(b.is_prep) - Number(a.is_prep));
  for (const r of ordered) {
    let name = r.name.trim().slice(0, 150) || 'Imported recipe';
    let key = keyOf(name);
    for (let n = 2; taken.has(key); n++) { name = `${r.name.trim().slice(0, 140)} (imported ${n})`; key = keyOf(name); }
    taken.add(key);
    const yq = parseQuantity(r.yield_quantity);
    const lines = r.ingredients.slice(0, 200).map((l) => {
      const q = parseQuantity(l.quantity);
      const ingId = l.is_recipe ? null : ingByKey.get(keyOf(l.ingredient)) ?? null;
      const subId = l.is_recipe ? nameToId.get(keyOf(l.ingredient)) ?? null : null;
      const unit = subId ? (l.unit ?? null) : l.unit;
      const noteParts = [l.note, !l.unit && l.unit_as_written ? `as written: ${[l.quantity, l.unit_as_written].filter(Boolean).join(' ')}` : null].filter(Boolean);
      return {
        ingredient_id: ingId ?? '', sub_recipe_id: subId ?? '',
        raw_text: (ingId || subId) ? '' : (l.as_written || l.ingredient).slice(0, 300),
        quantity: q && unit ? q.toFixed() : '', unit: q && unit ? unit : '', note: noteParts.join('; ').slice(0, 200),
      };
    });
    const { data: id, error } = await db.rpc('save_recipe', {
      p_org: orgId, p_recipe: null as unknown as string,
      p_header: {
        name, name_key: key, is_prep: r.is_prep, yield_qty: yq && yq.greaterThan(0) ? yq.toFixed() : '1',
        yield_unit: r.yield_unit ?? 'portion', category: r.category ?? '',
        notes: [
          r.yield_as_written ? `Yield as written: ${r.yield_as_written}` : 'Yield not written on the recipe: set how much it makes before using its cost.',
          r.method,
        ].filter(Boolean).join('\n\n').slice(0, 4000),
        status: 'draft', source: 'import', import_id: importId,
      },
      p_lines: lines,
    });
    if (error || !id) { console.error('save draft failed', error?.code, error?.message); continue; }
    // "Enough for 40 lb chicken": kept as a hint for the cook to confirm; nothing is charged until they attach it.
    if (r.covers) {
      const cq = parseQuantity(r.covers.quantity);
      await db.from('recipes').update({
        covers_qty: cq && cq.greaterThan(0) && r.covers.unit ? cq.toFixed() as unknown as number : null,
        covers_unit: cq && cq.greaterThan(0) && r.covers.unit ? r.covers.unit : null,
        covers_note: r.covers.item.trim().slice(0, 200) || null,
      }).eq('id', id);
    }
    nameToId.set(keyOf(r.name), id);
    saved++;
  }
  void createdBy;
  return saved;
}

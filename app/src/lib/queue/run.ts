import 'server-only';
// Works through every restaurant's reading queues (invoices, recipe imports): due items, retries whose wait is over,
// and reads that were interrupted. Used by the Netlify background worker (up to 15 minutes) and locally.
import { adminClient } from '@/lib/supabase/admin';
import { drainQueue } from '@/lib/invoices/process';
import { drainRecipeImports } from '@/lib/recipes/import';

const ACTIVE = ['queued', 'processing'] as const;

/** Organizations with something to read (or stuck mid-read). */
export async function orgsWithWork(): Promise<string[]> {
  const db = adminClient();
  const [{ data: inv }, { data: rec }] = await Promise.all([
    db.from('invoices').select('org_id').in('status', ACTIVE).limit(1000),
    db.from('recipe_imports').select('org_id').in('status', ACTIVE).limit(1000),
  ]);
  return [...new Set([...(inv ?? []), ...(rec ?? [])].map((r) => r.org_id))];
}

/** Drain until there's nothing due or the time budget is used. Returns true if work may remain. */
export async function runQueues(budgetMs: number): Promise<boolean> {
  const deadline = Date.now() + budgetMs;
  const orgs = await orgsWithWork();
  for (const org of orgs) {
    // A single read can take a few minutes; don't start new work in the last 5.
    if (Date.now() > deadline - 5 * 60_000) return true;
    await drainQueue(org, 20);
    await drainRecipeImports(org);
  }
  return false;
}

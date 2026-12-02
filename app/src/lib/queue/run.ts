import 'server-only';
// Works through every restaurant's reading queues (invoices, recipe imports): due items, retries whose wait is over,
// and reads that were interrupted. Used by the Netlify background worker (15-minute limit) and locally.
import { adminClient } from '@/lib/supabase/admin';
import { drainQueue } from '@/lib/invoices/process';
import { drainRecipeImports } from '@/lib/recipes/import';

/** The longest one read can take (2 tries × 280 s, plus saving), so a read started before the cut-off always finishes. */
export const LONGEST_READ_MS = 10 * 60_000;
/** Items taken from each restaurant per round, so one restaurant with many uploads can't hold up the others. */
const PER_ROUND = 3;

/** Organizations with something to read (or stuck mid-read). */
export async function orgsWithWork(): Promise<string[]> {
  const { data, error } = await adminClient().rpc('orgs_with_queued_work');
  if (error) throw new Error(`queue: could not list work (${error.code})`);
  return (data ?? []).map((r: { org_id: string }) => r.org_id);
}

/**
 * Take turns between restaurants (a few items each per round) until nothing is due or no new read could finish
 * inside `limitMs` (the worker's hard time limit). Returns true if work may remain (a fresh run should continue).
 */
export async function runQueues(limitMs: number): Promise<boolean> {
  const claimUntil = Date.now() + limitMs - LONGEST_READ_MS;
  if (claimUntil <= Date.now()) throw new Error('queue: time limit too short for one read');
  const orgs = await orgsWithWork();
  for (let round = 0; round < 50; round++) {
    let started = 0;
    for (const org of orgs) {
      if (Date.now() > claimUntil) return true;
      started += await drainQueue(org, PER_ROUND, claimUntil);
      started += await drainRecipeImports(org, PER_ROUND, claimUntil);
    }
    if (started === 0) return false; // nothing due right now (retries waiting are picked up by the 5-minute sweep)
  }
  return true;
}

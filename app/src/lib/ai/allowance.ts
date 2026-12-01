import 'server-only';
import { adminClient } from '@/lib/supabase/admin';

type Feature = 'invoice' | 'recipe' | 'advisor';

/**
 * Reserves AI allowance *before* a call (atomic in the database: parallel requests can't overshoot, and a call
 * that fails or times out still counts). Fail-closed: any problem checking means no AI call.
 * Returns the reservation id, or a plain-language error.
 */
export async function reserveAi(orgId: string, feature: Feature, pages = 1, invoiceId?: string): Promise<{ id: number } | { error: string }> {
  if (!process.env.ANTHROPIC_API_KEY) return { error: 'AI features aren’t switched on yet.' };
  const db = adminClient();
  const { data: id, error } = await db.rpc('ai_reserve', { p_org: orgId, p_feature: feature, p_pages: pages, p_invoice: invoiceId as string });
  if (error) { console.error('ai_reserve failed', error.code, error.message); return { error: 'We couldn’t check your AI allowance. Please try again.' }; }
  if (id === null || id === undefined) {
    const { data: a } = await db.rpc('ai_allowance', { p_org: orgId, p_feature: feature }).single();
    if (!a || a.allowed <= 0) return { error: 'This AI feature isn’t included in your plan.' };
    return { error: feature === 'invoice' || feature === 'recipe'
      ? `This month’s ${a.allowed} pages for reading ${feature === 'invoice' ? 'invoices' : 'recipes'} are used up. They reset on the 1st.`
      : `You’ve used this month’s ${a.allowed} AI requests. They reset on the 1st.` };
  }
  return { id: Number(id) };
}

/** Records what the reserved call actually used (tokens and estimated cost). Never throws. */
export async function settleAi(id: number, u: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | null, model: string, inUsdPerMTok: number, outUsdPerMTok: number) {
  const input = (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0);
  const output = u?.output_tokens ?? 0;
  const cost = (input * inUsdPerMTok + output * outUsdPerMTok) / 1e6;
  const { error } = await adminClient().rpc('ai_settle', { p_id: id, p_input: input, p_output: output, p_cost: Number(cost.toFixed(6)), p_model: model });
  if (error) console.error('ai_settle failed', error.code, error.message);
}

/** Small AI helpers (suggest buttons) share the advisor allowance. */
export const reserveHelper = (orgId: string) => reserveAi(orgId, 'advisor', 1);

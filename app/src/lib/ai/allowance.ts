import 'server-only';
import { adminClient } from '@/lib/supabase/admin';

/**
 * Fail-closed check of the organization's monthly AI allowance for small helper features
 * (setup suggestions, marinade coverage suggestions). They count against the advisor allowance.
 * Returns a plain-language error, or null when the call may go ahead.
 */
export async function aiHelperBlocked(orgId: string): Promise<string | null> {
  if (!process.env.ANTHROPIC_API_KEY) return 'AI suggestions aren’t switched on yet.';
  const { data: allowance, error } = await adminClient().rpc('ai_allowance', { p_org: orgId, p_feature: 'advisor' }).single();
  if (error || !allowance) return 'We couldn’t check your AI allowance. Please try again.';
  if (allowance.allowed <= 0) return 'AI suggestions aren’t included in your plan.';
  if (allowance.used >= allowance.allowed) return `You’ve used this month’s ${allowance.allowed} AI requests. They reset on the 1st.`;
  return null;
}

export async function recordHelperUsage(orgId: string, u: { input_tokens?: number | null; output_tokens?: number | null }, model: string, inUsd: number, outUsd: number) {
  const input = u.input_tokens ?? 0, output = u.output_tokens ?? 0;
  const cost = (input * inUsd + output * outUsd) / 1e6;
  await adminClient().from('ai_usage').insert({ org_id: orgId, feature: 'advisor', pages: 1, input_tokens: input, output_tokens: output, cost_usd: Number(cost.toFixed(6)), model });
}

import 'server-only';
import { adminClient } from '@/lib/supabase/admin';

/** POS connection changes are made with the service role (no auth.uid()), so they're audited explicitly. Never log tokens. */
export async function auditPos(orgId: string, actorId: string | null, action: string, details: Record<string, unknown> = {}) {
  const { error } = await adminClient().from('audit_log').insert({ org_id: orgId, actor_id: actorId, action, entity_type: action.startsWith('billing.') ? 'subscriptions' : action.startsWith('admin.') ? 'organizations' : 'pos_connections', entity_id: null, details: details as never });
  if (error) console.error('pos audit failed', error.code);
}

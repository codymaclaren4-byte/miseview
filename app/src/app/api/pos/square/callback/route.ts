import { timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { createClient, getUserClaims } from '@/lib/supabase/server';
import { adminClient } from '@/lib/supabase/admin';
import { publicEnv } from '@/lib/env';
import { exchangeCode, listLocations, revokeToken, squareConfig, SQUARE_STATE_COOKIE } from '@/lib/pos/square';
import { accessToken } from '@/lib/pos/sync';
import { auditPos } from '@/lib/pos/audit';
import { seal } from '@/lib/pos/seal';

// Square sends the owner back here after they approve (or cancel) read-only access.
export async function GET(request: NextRequest) {
  const back = (status: string) => NextResponse.redirect(`${publicEnv.appUrl}/sales/connect?square=${status}`);
  const jar = await cookies();
  const saved = jar.get(SQUARE_STATE_COOKIE)?.value ?? '';
  jar.delete({ name: SQUARE_STATE_COOKIE, path: '/api/pos/square' });
  const sp = request.nextUrl.searchParams;
  if (sp.get('error')) return back('cancelled');

  const [savedState, orgId] = saved.split('.');
  const state = sp.get('state') ?? '';
  const code = sp.get('code') ?? '';
  const same = !!savedState && savedState.length === state.length && timingSafeEqual(Buffer.from(savedState), Buffer.from(state));
  if (!same || !orgId || !code || code.length > 500) return back('expired');

  // The person finishing must still be an owner/manager of the org that started it.
  const user = await getUserClaims();
  if (!user) return NextResponse.redirect(`${publicEnv.appUrl}/login`);
  const supabase = await createClient();
  const { data: m } = await supabase.from('memberships').select('role').eq('org_id', orgId).eq('user_id', user.id).maybeSingle();
  if (!m || (m.role !== 'owner' && m.role !== 'manager')) return back('failed');
  const cfg = squareConfig();
  if (!cfg) return back('failed');

  try {
    const tok = await exchangeCode(cfg, code);
    const locations = (await listLocations(cfg, tok.access_token)).filter((l) => (l.status ?? 'ACTIVE') === 'ACTIVE');
    const db = adminClient();
    const { data: prev } = await db.from('pos_connections').select('id, merchant_id').eq('org_id', orgId).eq('provider', 'square').maybeSingle();
    if (prev && prev.merchant_id !== tok.merchant_id) {
      // A different Square account: release the old one's token, then start fresh.
      try { await revokeToken(cfg, await accessToken(cfg, prev.id), true); } catch { /* best effort */ }
      await db.from('pos_connections').delete().eq('id', prev.id);
    }
    const sameAccount = prev && prev.merchant_id === tok.merchant_id;
    const { data: conn, error } = await db.from('pos_connections').upsert({
      ...(sameAccount ? { id: prev.id } : {}),
      org_id: orgId, provider: 'square', merchant_id: tok.merchant_id, merchant_name: (locations[0]?.business_name ?? null)?.slice(0, 200) ?? null,
      status: 'active', last_error: null, connected_by: user.id, updated_at: new Date().toISOString(),
    }, { onConflict: 'org_id,provider' }).select('id').single();
    if (error || !conn) throw new Error(`save connection (${error?.code})`);
    const { error: tErr } = await db.from('pos_tokens').upsert({
      connection_id: conn.id, access_token_enc: seal(tok.access_token), refresh_token_enc: seal(tok.refresh_token), expires_at: tok.expires_at ?? null, updated_at: new Date().toISOString(),
    });
    if (tErr) throw new Error(`save token (${tErr.code})`);

    // One restaurant, one Square location: link them automatically.
    const { data: ours } = await db.from('locations').select('id').eq('org_id', orgId).eq('active', true);
    const { count } = await db.from('pos_location_links').select('*', { count: 'exact', head: true }).eq('connection_id', conn.id);
    if (!count && ours?.length === 1 && locations.length === 1) {
      await db.from('pos_location_links').insert({ connection_id: conn.id, org_id: orgId, location_id: ours[0].id, external_location_id: locations[0].id, external_location_name: locations[0].name ?? null });
    }
    await auditPos(orgId, user.id, 'pos.connected', { provider: 'square', merchant_id: tok.merchant_id });
    return back('connected');
  } catch (e) {
    console.error('square connect failed', e instanceof Error ? e.message : 'unknown');
    return back('failed');
  }
}

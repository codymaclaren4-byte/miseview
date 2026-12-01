import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { formatDate } from '@/core/format';
import { listLocations, squareConfig, SquareError, type SqLocation } from '@/lib/pos/square';
import { adminClient } from '@/lib/supabase/admin';
import { accessToken } from '@/lib/pos/sync';
import { AutoPrices, ConnectSquare, Disconnect, LocationLink, RequestIntegration, SyncNow } from './ConnectControls';

export const metadata: Metadata = { title: 'Connect your POS' };

const NOTICES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: 'Square is connected. Link your locations below if needed, then MiseView pulls your sales automatically.' },
  cancelled: { ok: false, text: 'Square connection was cancelled. Nothing was changed.' },
  expired: { ok: false, text: 'That Square approval took too long or came from another browser. Please click Connect Square again.' },
  failed: { ok: false, text: 'We couldn’t finish connecting Square. Please try again. If it keeps happening, contact support@miseview.com.' },
};

// Other POS systems: not connected directly yet (honest status). Their item-sales CSV export works today.
const OTHERS: { id: string; name: string }[] = [
  { id: 'toast', name: 'Toast' }, { id: 'clover', name: 'Clover' }, { id: 'lightspeed', name: 'Lightspeed' }, { id: 'spoton', name: 'SpotOn' },
  { id: 'revel', name: 'Revel' }, { id: 'touchbistro', name: 'TouchBistro' }, { id: 'heartland', name: 'Heartland' }, { id: 'other', name: 'Another POS' },
];

export default async function ConnectPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') redirect('/');
  const sp = await searchParams;
  const notice = sp.square ? NOTICES[sp.square] : undefined;
  const supabase = await createClient();
  const cfg = squareConfig();
  const [{ data: conn }, { data: locations }, { data: requests }] = await Promise.all([
    supabase.from('pos_connections').select('id, merchant_name, status, last_sync_at, synced_through, last_error, created_at, auto_menu_prices, menu_new_items').eq('org_id', ws.org.id).eq('provider', 'square').maybeSingle(),
    supabase.from('locations').select('id, name, active').eq('org_id', ws.org.id).order('name'),
    supabase.from('integration_requests').select('provider').eq('org_id', ws.org.id),
  ]);
  const { data: links } = conn ? await supabase.from('pos_location_links').select('location_id, external_location_id, external_location_name').eq('connection_id', conn.id) : { data: [] };
  let squareLocations: SqLocation[] = [];
  let squareErr = false;
  if (conn && cfg && conn.status === 'active') {
    try { squareLocations = (await listLocations(cfg, await accessToken(cfg, conn.id))).filter((l) => (l.status ?? 'ACTIVE') === 'ACTIVE'); } catch (e) {
      if (e instanceof SquareError && e.needsReconnect) {
        // Access was removed at Square: say so now rather than at the next sync.
        conn.status = 'needs_reconnect';
        conn.last_error = 'Square access was removed or expired. Please reconnect Square.';
        await adminClient().from('pos_connections').update({ status: conn.status, last_error: conn.last_error }).eq('id', conn.id).eq('org_id', ws.org.id);
      } else squareErr = true;
    }
  }
  // Keep showing a linked Square location even if Square couldn't be reached just now.
  const options = [...squareLocations.map((l) => ({ id: l.id, name: l.name ?? l.id }))];
  for (const l of links ?? []) if (!options.some((o) => o.id === l.external_location_id)) options.push({ id: l.external_location_id, name: l.external_location_name ?? l.external_location_id });
  // Inactive locations appear only while still linked, so the link can be removed (they don't receive new sales).
  const shown = (locations ?? []).filter((l) => l.active || (links ?? []).some((k) => k.location_id === l.id));
  const requested = new Set((requests ?? []).map((r) => r.provider));
  const unlinked = shown.filter((l) => !(links ?? []).some((k) => k.location_id === l.id));

  return (
    <div className="page wide">
      <nav className="crumbs"><Link href="/sales">Sales</Link> / Connect your POS</nav>
      <header className="page-head">
        <p className="eyebrow">Sales</p>
        <h1 className="h3">Connect your POS</h1>
        <p className="muted small">A connected POS sends item sales to MiseView automatically (read-only: MiseView can’t change anything in your POS). Any POS also works by uploading a sales export on the Sales page.</p>
      </header>
      {notice && <p className={notice.ok ? 'notice ok' : 'notice'} role="status">{notice.text}</p>}

      <section aria-labelledby="sq-h" className="equip-card pos-card">
        <h2 id="sq-h" className="h4">Square</h2>
        {!cfg ? (
          <p className="muted small">Not available yet: Square connections are still being set up on MiseView’s side. Upload a Square “Item sales” export on the <Link className="inline-link" href="/sales">Sales page</Link> for now.</p>
        ) : !conn ? (
          <>
            <p className="small">Sign in to Square and approve read-only access to orders, items and locations. MiseView pulls the last 8 weeks of item sales, then keeps them up to date.</p>
            <ConnectSquare />
          </>
        ) : (
          <>
            <p className="small">
              {conn.status === 'active' ? <span className="badge badge-ok">Connected</span> : <span className="badge badge-bad">Needs reconnecting</span>}{' '}
              {conn.merchant_name ?? 'Square account'} · {conn.last_sync_at ? `last synced ${formatDate(conn.last_sync_at)}${conn.synced_through ? `, sales through ${formatDate(conn.synced_through)}` : ''}` : 'not synced yet'}
            </p>
            {conn.last_error && <p className="err-msg small">{conn.last_error}</p>}
            {conn.status !== 'active' && <ConnectSquare label="Reconnect Square" />}
            {conn.status === 'active' && (
              <>
                {squareErr && <p className="err-msg small">Couldn’t reach Square just now to list your locations. Refresh to try again.</p>}
                <div className="table-wrap">
                  <table className="table compact">
                    <thead><tr><th scope="col">MiseView location</th><th scope="col">Square location</th></tr></thead>
                    <tbody>{shown.map((l) => (
                      <tr key={l.id}><td>{l.name}{!l.active && <span className="muted small"> (inactive: not syncing)</span>}</td><td>
                        <LocationLink locationId={l.id} value={(links ?? []).find((k) => k.location_id === l.id)?.external_location_id ?? ''} options={options} />
                      </td></tr>
                    ))}</tbody>
                  </table>
                </div>
                {unlinked.length > 0 && (links ?? []).length === 0 && <p className="warn-text small">Choose which Square location feeds each MiseView location. Nothing syncs until at least one is linked.</p>}
                <p className="muted small">Sales sync automatically a few times a day when someone opens MiseView. Days you already uploaded from a file are kept as they are (never counted twice). Refunds are subtracted; gift cards are marked as not food sales.</p>
                <SyncNow />
                <AutoPrices on={conn.auto_menu_prices} />
                <p className="small"><Link className="inline-link" href="/menu/import">Import menu items from Square</Link>{conn.menu_new_items > 0 ? ` (${conn.menu_new_items} not on your MiseView menu yet)` : ''}</p>
              </>
            )}
            <Disconnect />
          </>
        )}
      </section>

      <section aria-labelledby="other-h">
        <h2 id="other-h" className="h4">Other POS systems</h2>
        <p className="muted small">Not connected directly yet. Until then, export item sales as a CSV and upload it on the <Link className="inline-link" href="/sales">Sales page</Link>: MiseView reads exports from any POS. Tell us which one you use and we’ll prioritise it.</p>
        <div className="equip-grid">
          {OTHERS.map((o) => (
            <div key={o.id} className="equip-card">
              <h3 className="h4">{o.name}</h3>
              <p className="muted small">Upload its item sales (product mix) export for now.</p>
              <div><RequestIntegration provider={o.id} requested={requested.has(o.id)} /></div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

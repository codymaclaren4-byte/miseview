import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { adminClient } from '@/lib/supabase/admin';
import { formatDate } from '@/core/format';
import { listLocations, squareConfig, SquareError, type SqLocation } from '@/lib/pos/square';
import { accessToken } from '@/lib/pos/sync';
import { AutoPrices, ConnectSquare, Disconnect, LocationLink, RequestIntegration, SyncNow, ToastKeyForm } from './ConnectControls';

export const metadata: Metadata = { title: 'Connect your POS' };

const NOTICES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: 'Square is connected. Link your locations below if needed, then MiseView pulls your sales automatically.' },
  cancelled: { ok: false, text: 'Square connection was cancelled. Nothing was changed.' },
  expired: { ok: false, text: 'That Square approval took too long or came from another browser. Please click Connect Square again.' },
  failed: { ok: false, text: 'We couldn’t finish connecting Square. Please try again. If it keeps happening, contact support@miseview.com.' },
};

// Other POS systems: not connected directly yet (honest status). Their item-sales CSV export works today.
const OTHERS: { id: string; name: string }[] = [
  { id: 'clover', name: 'Clover' }, { id: 'lightspeed', name: 'Lightspeed' }, { id: 'spoton', name: 'SpotOn' },
  { id: 'revel', name: 'Revel' }, { id: 'touchbistro', name: 'TouchBistro' }, { id: 'heartland', name: 'Heartland' }, { id: 'other', name: 'Another POS' },
];

type Conn = { id: string; provider: string; merchant_name: string | null; status: string; last_sync_at: string | null; synced_through: string | null; last_error: string | null; auto_menu_prices: boolean; menu_new_items: number };
type LinkRow = { connection_id: string; location_id: string; external_location_id: string; external_location_name: string | null };

export default async function ConnectPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') redirect('/');
  const sp = await searchParams;
  const notice = sp.square ? NOTICES[sp.square] : undefined;
  const supabase = await createClient();
  const cfg = squareConfig();
  const [{ data: conns }, { data: locations }, { data: requests }] = await Promise.all([
    supabase.from('pos_connections').select('id, provider, merchant_name, status, last_sync_at, synced_through, last_error, auto_menu_prices, menu_new_items').eq('org_id', ws.org.id),
    supabase.from('locations').select('id, name, active').eq('org_id', ws.org.id).order('name'),
    supabase.from('integration_requests').select('provider').eq('org_id', ws.org.id),
  ]);
  const square = (conns ?? []).find((c) => c.provider === 'square') as Conn | undefined;
  const toast = (conns ?? []).find((c) => c.provider === 'toast') as Conn | undefined;
  const ids = (conns ?? []).map((c) => c.id);
  const { data: links } = ids.length ? await supabase.from('pos_location_links').select('connection_id, location_id, external_location_id, external_location_name').in('connection_id', ids) : { data: [] as LinkRow[] };
  const linksOf = (c?: Conn) => (links ?? []).filter((l) => c && l.connection_id === c.id);

  let squareLocations: SqLocation[] = [];
  let squareErr = false;
  if (square && cfg && square.status === 'active') {
    try { squareLocations = (await listLocations(cfg, await accessToken(cfg, square.id))).filter((l) => (l.status ?? 'ACTIVE') === 'ACTIVE'); } catch (e) {
      if (e instanceof SquareError && e.needsReconnect) {
        // Access was removed at Square: say so now rather than at the next sync.
        square.status = 'needs_reconnect';
        square.last_error = 'Square access was removed or expired. Please reconnect Square.';
        await adminClient().from('pos_connections').update({ status: square.status, last_error: square.last_error }).eq('id', square.id).eq('org_id', ws.org.id);
      } else squareErr = true;
    }
  }
  const squareOptions = squareLocations.map((l) => ({ id: l.id, name: l.name ?? l.id }));
  for (const l of linksOf(square)) if (!squareOptions.some((o) => o.id === l.external_location_id)) squareOptions.push({ id: l.external_location_id, name: l.external_location_name ?? l.external_location_id });
  // Inactive locations appear only while still linked, so the link can be removed (they don't receive new sales).
  const shownFor = (c?: Conn) => (locations ?? []).filter((l) => l.active || linksOf(c).some((k) => k.location_id === l.id));
  const requested = new Set((requests ?? []).map((r) => r.provider));

  const statusLine = (c: Conn, name: string) => (
    <p className="small">
      {c.status === 'active' ? <span className="badge badge-ok">Connected</span> : <span className="badge badge-bad">Needs reconnecting</span>}{' '}
      {c.merchant_name && c.merchant_name !== name ? `${c.merchant_name} · ` : ''}{c.last_sync_at ? `last synced ${formatDate(c.last_sync_at)}${c.synced_through ? `, sales through ${formatDate(c.synced_through)}` : ''}` : 'not synced yet'}
    </p>
  );
  const locationTable = (c: Conn, provider: 'square' | 'toast', options?: { id: string; name: string }[]) => (
    <div className="table-wrap">
      <table className="table compact">
        <thead><tr><th scope="col">MiseView location</th><th scope="col">{provider === 'toast' ? 'Toast location ID' : 'Square location'}</th></tr></thead>
        <tbody>{shownFor(c).map((l) => {
          const link = linksOf(c).find((k) => k.location_id === l.id);
          return (
            <tr key={l.id}>
              <td>{l.name}{!l.active && <span className="muted small"> (inactive: not syncing)</span>}{provider === 'toast' && link?.external_location_name && <div className="muted small">Toast: {link.external_location_name}</div>}</td>
              <td><LocationLink provider={provider} locationId={l.id} value={link?.external_location_id ?? ''} options={options} /></td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
  const after = (c: Conn, name: string) => (
    <>
      {linksOf(c).length === 0 && <p className="warn-text small">Link at least one location. Nothing syncs until then.</p>}
      <p className="muted small">Sales sync automatically every hour. Days you uploaded from a file are kept as they are (never counted twice). New {name} menu items are added to your menu automatically and marked “needs details” until you add what goes in them.</p>
      <AutoPrices provider={c.provider as 'square' | 'toast'} on={c.auto_menu_prices} />
    </>
  );

  return (
    <div className="page wide">
      <nav className="crumbs"><Link href="/sales">Sales</Link> / Connect your POS</nav>
      <header className="page-head">
        <p className="eyebrow">Sales</p>
        <h1 className="h3">Connect your POS</h1>
        <p className="muted small">A connected POS sends item sales and menu items to MiseView automatically (read-only: MiseView can’t change anything in your POS). Prefer not to connect? Upload a sales export on the <Link className="inline-link" href="/sales">Sales page</Link> instead; it works with any POS.</p>
      </header>
      {notice && <p className={notice.ok ? 'notice ok' : 'notice'} role="status">{notice.text}</p>}

      <section aria-labelledby="toast-h" className="equip-card pos-card">
        <h2 id="toast-h" className="h4">Toast <span className="badge badge-info">Beta</span></h2>
        <p className="muted small">New: after connecting, compare one day with Toast’s own sales summary and tell us at support@miseview.com if anything differs.</p>
        {toast && statusLine(toast, 'Toast')}
        {toast?.last_error && <p className="err-msg small">{toast.last_error}</p>}
        {toast?.status === 'active' && (<>{locationTable(toast, 'toast')}{after(toast, 'Toast')}</>)}
        {(!toast || toast.status !== 'active') && (
          <>
            <details className="how-to" open={!toast}>
              <summary>How to find your Toast access key (about 5 minutes)</summary>
              <ol className="howto-steps small">
                <li>Sign in to <strong>Toast Web</strong> as an owner or admin (on a computer, not the POS terminal).</li>
                <li>Go to <strong>Integrations → Toast API access → Manage credentials</strong>.</li>
                <li>Click the arrow next to <strong>Create new credentials</strong> and choose <strong>Standard API</strong>.</li>
                <li>Name it <strong>MiseView</strong>. Under scopes, tick <strong>orders:read</strong>, <strong>menus:read</strong> and <strong>restaurants:read</strong>. Choose the locations to include, then click <strong>Apply</strong> and <strong>Confirm</strong>.</li>
                <li>On the credentials page, use <strong>Copy API Access URL</strong>, <strong>Copy Client ID</strong> and the client secret, and paste them below. (<strong>View credentials in JSON format</strong> shows all of them together.)</li>
                <li>Toast emails you each location’s <strong>ID (GUID)</strong>. After connecting, paste each one next to its MiseView location.</li>
              </ol>
              <p className="fine">Standard API access needs a Toast plan of RMS Essentials or higher at each location. It’s read-only: MiseView can’t change orders, menus or anything else in Toast.</p>
            </details>
            <ToastKeyForm replacing={!!toast} />
          </>
        )}
        {toast?.status === 'active' && (
          <details className="how-to"><summary>Replace the access key</summary><ToastKeyForm replacing /></details>
        )}
        {toast && <Disconnect provider="toast" />}
      </section>

      <section aria-labelledby="sq-h" className="equip-card pos-card">
        <h2 id="sq-h" className="h4">Square <span className="badge badge-info">Beta</span></h2>
        {!cfg && square ? (
          <>
            {statusLine(square, 'Square')}
            <p className="muted small">Square syncing is paused while it’s being set up on MiseView’s side. Sales already imported stay.</p>
            <Disconnect provider="square" />
          </>
        ) : !cfg ? (
          <p className="muted small">Not available yet: Square connections are still being set up on MiseView’s side. Upload a Square “Item sales” export on the <Link className="inline-link" href="/sales">Sales page</Link> for now.</p>
        ) : !square ? (
          <>
            <p className="small">Sign in to Square and approve read-only access to orders, items and locations. MiseView pulls the last 8 weeks of item sales and your item library, then keeps them up to date.</p>
            <ConnectSquare />
          </>
        ) : (
          <>
            {statusLine(square, 'Square')}
            {square.last_error && <p className="err-msg small">{square.last_error}</p>}
            {square.status !== 'active' && <ConnectSquare label="Reconnect Square" />}
            {square.status === 'active' && (
              <>
                {squareErr && <p className="err-msg small">Couldn’t reach Square just now to list your locations. Refresh to try again.</p>}
                {locationTable(square, 'square', squareOptions)}
                {after(square, 'Square')}
              </>
            )}
            <Disconnect provider="square" />
          </>
        )}
      </section>

      {((cfg && square?.status === 'active') || toast?.status === 'active') && <div className="pos-card"><SyncNow /></div>}

      <section aria-labelledby="other-h">
        <h2 id="other-h" className="h4">Other POS systems</h2>
        <p className="muted small">Not connected directly yet. Until then, export item sales as a CSV and upload it on the <Link className="inline-link" href="/sales">Sales page</Link>, and your menu on <Link className="inline-link" href="/menu/import">Menu → Import from POS</Link>: MiseView reads exports from any POS. Tell us which one you use and we’ll prioritise it.</p>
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

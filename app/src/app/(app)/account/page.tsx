import type { Metadata } from 'next';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { DeleteLogin, DeleteRestaurant, RecapEmailToggle } from './AccountControls';
import { PasswordForm } from './PasswordForm';

export const metadata: Metadata = { title: 'Account & data' };

export default async function AccountPage() {
  const ws = await requireWorkspace();
  const canExport = ws.org.role === 'owner' || ws.org.role === 'manager';
  const supabase = await createClient();
  const [{ data: profile }, { data: auth }] = await Promise.all([
    supabase.from('profiles').select('weekly_recap_email').eq('id', ws.user.id).maybeSingle(),
    supabase.auth.getUser(),
  ]);
  // An "email" identity means the login has a password; Google-only logins don't (they can set one by email link).
  // If the lookup fails (e.g. the session was just ended elsewhere), show the password form rather than wrongly saying "Google".
  const hasPassword = auth.user ? (auth.user.identities ?? []).some((i) => i.provider === 'email') : true;
  return (
    <div className="page narrow">
      <header className="page-head">
        <p className="eyebrow">Workspace</p>
        <h1 className="h3">Account &amp; data</h1>
        <p className="muted small">Your data belongs to you. Download it any time, or delete it.</p>
      </header>
      {ws.user.email && (
        <section className="equip-card" id="password" aria-labelledby="pw-h">
          <h2 id="pw-h" className="h4">Password</h2>
          <PasswordForm hasPassword={hasPassword} email={ws.user.email} />
        </section>
      )}
      <section className="equip-card" aria-labelledby="exp-h">
        <h2 id="exp-h" className="h4">Download your data</h2>
        {canExport ? (
          <>
            <p className="small">Everything entered for {ws.org.name} (invoices, recipes, menu, sales, inventory counts, weekly P&amp;L) as spreadsheet files in one ZIP.</p>
            <p><a className="btn btn-ghost" href="/api/export" download>Download all data (.zip)</a></p>
          </>
        ) : <p className="muted small">Owners and managers can download the restaurant’s data.</p>}
      </section>
      {canExport && (
        <section className="equip-card" id="recap-email" aria-labelledby="rec-h">
          <h2 id="rec-h" className="h4">Weekly recap email</h2>
          <p className="small">Every Monday morning: last week’s food cost and the biggest places money went, in dollars, each with one thing to do. The same recap is on the Overview. Sent to owners and managers, for each restaurant you belong to.</p>
          <RecapEmailToggle initial={profile?.weekly_recap_email ?? true} />
        </section>
      )}
      {ws.org.role === 'owner' && (
        <section className="equip-card" aria-labelledby="delr-h">
          <h2 id="delr-h" className="h4">Delete this restaurant</h2>
          <DeleteRestaurant name={ws.org.name} />
        </section>
      )}
      <section className="equip-card" aria-labelledby="dell-h">
        <h2 id="dell-h" className="h4">Delete my login</h2>
        <DeleteLogin />
      </section>
      <p className="fine">Questions about your data or privacy: <a className="inline-link" href="mailto:support@miseview.com">support@miseview.com</a>. See our <a className="inline-link" href="https://miseview.com/privacy">Privacy Policy</a>.</p>
    </div>
  );
}

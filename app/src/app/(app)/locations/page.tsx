import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { TIMEZONES } from '@/lib/timezones';
import { AddLocation, LocationRow } from './LocationForms';

export const metadata: Metadata = { title: 'Locations' };

export default async function LocationsPage() {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') redirect('/');
  const supabase = await createClient();
  const [{ data: locs }, { data: org }, { data: sub }] = await Promise.all([
    supabase.from('locations').select('id, name, address, timezone, active').eq('org_id', ws.org.id).order('active', { ascending: false }).order('name'),
    supabase.from('organizations').select('timezone').eq('id', ws.org.id).single(),
    supabase.from('subscriptions').select('status, plan_code').eq('org_id', ws.org.id).maybeSingle(),
  ]);
  const isOwner = ws.org.role === 'owner';
  const open = (locs ?? []).filter((l) => l.active).length;
  const priceNote = sub?.status === 'beta' ? '' : sub?.plan_code === 'standard_annual'
    ? 'Each open location adds $1,948 a year. Adding one charges your card now for the rest of your billing year (prorated); closing one leaves a credit on your next invoice. Nothing is charged during the free trial.'
    : 'Each open location adds $179 a month. Adding one charges your card now for the rest of this month (prorated); closing one leaves a credit on your next invoice. Nothing is charged during the free trial.';
  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Workspace</p>
          <h1 className="h3">Locations</h1>
          <p className="muted small">{open} open location{open === 1 ? '' : 's'}. Each location has its own invoices, sales and weekly P&amp;L; recipes and the menu are shared.</p>
        </div>
      </header>
      {isOwner ? <AddLocation timezones={TIMEZONES} defaultTz={org?.timezone ?? 'America/New_York'} priceNote={priceNote} /> : <p className="muted small">Only the owner can add or close locations (it changes the bill). You can edit names and time zones.</p>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th scope="col">Location</th><th scope="col">Time zone</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{(locs ?? []).map((l) => <LocationRow key={l.id} loc={l} timezones={TIMEZONES} canEdit isOwner={isOwner} />)}</tbody>
        </table>
      </div>
      <p className="fine">Closing a location keeps all its history. It stops counting toward your bill and stops receiving POS sales; you can reopen it any time.</p>
    </div>
  );
}

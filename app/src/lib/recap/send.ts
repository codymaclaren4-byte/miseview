import 'server-only';
import { adminClient } from '@/lib/supabase/admin';
import { fetchAll } from '@/lib/supabase/paging';
import { publicEnv } from '@/lib/env';
import { emailReady, sendEmail } from '@/lib/email/send';
import { reportError } from '@/lib/errors/report';
import { addDays } from '@/core/costing';
import { getRecap } from './load';
import { recapEmail } from './email';
import { unsubscribeUrl } from './unsubscribe';
import { localClock, recapDue, recapWeekFor, weekIsFinal } from './schedule';

const ACCESS = ['beta', 'active', 'trialing', 'past_due'];
/** A claim still at 'sending' after this long means the run was cut off: release it so the email is retried. */
const STALE_CLAIM_MS = 15 * 60_000;
/** Sending can take up to 10 s (mail service timeout): never claim with less time than this left in the run. */
const SEND_TIME_MS = 12_000;

/**
 * Emails the weekly recap to each owner and manager (who hasn't turned it off) of every restaurant with access, on
 * Monday (Tuesday catch-up) from 7 a.m. local time. It waits until the week's data is in: the week is final (same
 * rule as the P&L freeze) or sales for the week's last day are already imported. Each person is claimed in
 * `recap_emails` ('sending', then 'sent'), so overlapping runs never send twice; a failed send releases the claim and
 * a claim cut off mid-send is released after 15 minutes. Stops before `deadline`.
 * `only` limits the run to some restaurants (integration tests use it so they never touch anyone else).
 */
export async function sendDueRecaps(deadline: number, { now = new Date(), only }: { now?: Date; only?: string[] } = {}) {
  if (!emailReady()) return { sent: 0, failed: 0, waiting: 0, note: 'email not configured' };
  const db = adminClient();
  const orgs = await fetchAll((a, b) => {
    let q = db.from('organizations').select('id, name, timezone, week_starts_on, subscriptions!inner(status)').in('subscriptions.status', ACCESS);
    if (only) q = q.in('id', only);
    return q.order('id').range(a, b);
  });
  let sent = 0, failed = 0, waiting = 0;
  for (const org of orgs) {
    if (deadline - Date.now() < SEND_TIME_MS + 4_000) break;
    const clock = localClock(org.timezone, now);
    if (!recapDue(clock)) continue;
    try {
      const weekStart = recapWeekFor(clock.date, org.week_starts_on ?? 1);
      const weekEnd = addDays(weekStart, 6);
      await db.from('recap_emails').delete().eq('org_id', org.id).eq('week_start', weekStart).eq('status', 'sending')
        .lt('sent_at', new Date(Date.now() - STALE_CLAIM_MS).toISOString());
      const [{ data: access }, { data: members }, { data: done }] = await Promise.all([
        db.rpc('org_has_access', { p_org: org.id }),
        db.from('memberships').select('user_id').eq('org_id', org.id).in('role', ['owner', 'manager']),
        db.from('recap_emails').select('user_id').eq('org_id', org.id).eq('week_start', weekStart),
      ]);
      if (access !== true) continue;
      const doneIds = new Set((done ?? []).map((d) => d.user_id));
      const candidates = (members ?? []).map((m) => m.user_id).filter((id) => !doneIds.has(id));
      if (!candidates.length) continue;
      const { data: prefs } = await db.from('profiles').select('id, weekly_recap_email').in('id', candidates);
      const off = new Set((prefs ?? []).filter((p) => p.weekly_recap_email === false).map((p) => p.id));
      const todo = candidates.filter((id) => !off.has(id));
      if (!todo.length) continue;
      // Wait for the week's data: final, or the last day's sales already in. Cheap checks before building the recap.
      const salesCount = async (from: string) => (await db.from('sales_lines').select('id', { count: 'exact', head: true })
        .eq('org_id', org.id).gte('sale_date', from).lte('sale_date', weekEnd)).count ?? 0;
      if (!weekIsFinal(weekStart, clock.date) && (await salesCount(weekEnd)) === 0) { waiting++; continue; }
      if ((await salesCount(weekStart)) === 0) continue; // no sales that week: nothing to say (the Overview explains)
      const recap = await getRecap(db, org.id, weekStart, null);
      if (!recap.hasSales) continue;
      for (const userId of todo) {
        if (deadline - Date.now() < SEND_TIME_MS) break;
        const match = () => ({ org_id: org.id, week_start: weekStart, user_id: userId });
        const { error: claimErr } = await db.from('recap_emails').insert({ ...match(), status: 'sending' });
        if (claimErr) continue; // already claimed by another run
        const markSent = () => db.from('recap_emails').update({ status: 'sent', sent_at: new Date().toISOString() }).match(match());
        const { data: u } = await db.auth.admin.getUserById(userId);
        const to = u?.user?.email;
        if (!to) { await markSent(); continue; } // no address: nothing to retry
        const unsub = unsubscribeUrl(publicEnv.appUrl, userId);
        const mail = recapEmail(recap, org.name, publicEnv.appUrl, unsub);
        const ok = await sendEmail(to, mail.subject, mail.text, mail.html, [
          { Name: 'List-Unsubscribe', Value: `<${unsub}>` },
          { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
        ]);
        if (ok) { sent++; await markSent(); }
        else { failed++; await db.from('recap_emails').delete().match(match()); }
      }
    } catch (e) {
      failed++;
      await reportError('cron', 'weekly-recap', e);
    }
  }
  return { sent, failed, waiting };
}

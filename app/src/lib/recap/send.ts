import 'server-only';
import { adminClient } from '@/lib/supabase/admin';
import { publicEnv } from '@/lib/env';
import { emailReady, sendEmail } from '@/lib/email/send';
import { recentWeeks } from '@/lib/pnl/freeze';
import { reportError } from '@/lib/errors/report';
import { getRecap } from './load';
import { recapEmail } from './email';
import { unsubscribeUrl } from './unsubscribe';
import { localWeekdayHour, recapDue } from './schedule';

const ACCESS = ['beta', 'active', 'trialing', 'past_due'];

/**
 * Emails last week's recap to each owner and manager (who hasn't turned it off) of every restaurant with access whose
 * local time makes it due. Each person is claimed in `recap_emails` before sending, so overlapping runs never send
 * twice; a failed send releases the claim so the next hourly run tries again. Stops before `deadline`.
 * `only` limits the run to some restaurants (integration tests use it so they never touch anyone else).
 */
export async function sendDueRecaps(deadline: number, { now = new Date(), only }: { now?: Date; only?: string[] } = {}) {
  if (!emailReady()) return { sent: 0, failed: 0, note: 'email not configured' };
  const db = adminClient();
  let q = db.from('organizations').select('id, name, timezone, week_starts_on, subscriptions!inner(status)').in('subscriptions.status', ACCESS);
  if (only) q = q.in('id', only);
  const { data: orgs, error } = await q.order('id').limit(5000);
  if (error) throw new Error('Could not list restaurants for the weekly recap.');
  let sent = 0, failed = 0;
  for (const org of orgs ?? []) {
    if (Date.now() > deadline - 6_000) break;
    if (!recapDue(localWeekdayHour(org.timezone, now))) continue;
    try {
      const { data: access } = await db.rpc('org_has_access', { p_org: org.id });
      if (access !== true) continue;
      const weekStart = recentWeeks(2, org.week_starts_on ?? 1, org.timezone)[1];
      const [{ data: members }, { data: done }] = await Promise.all([
        db.from('memberships').select('user_id').eq('org_id', org.id).in('role', ['owner', 'manager']),
        db.from('recap_emails').select('user_id').eq('org_id', org.id).eq('week_start', weekStart),
      ]);
      const doneIds = new Set((done ?? []).map((d) => d.user_id));
      const candidates = (members ?? []).map((m) => m.user_id).filter((id) => !doneIds.has(id));
      if (!candidates.length) continue;
      const { data: prefs } = await db.from('profiles').select('id, weekly_recap_email').in('id', candidates);
      const off = new Set((prefs ?? []).filter((p) => p.weekly_recap_email === false).map((p) => p.id));
      const todo = candidates.filter((id) => !off.has(id));
      if (!todo.length) continue;
      const recap = await getRecap(db, org.id, weekStart, null);
      if (!recap.hasSales) continue; // nothing to say: no email (the Overview explains what's missing)
      for (const userId of todo) {
        if (Date.now() > deadline - 3_000) break;
        const { error: claimErr } = await db.from('recap_emails').insert({ org_id: org.id, week_start: weekStart, user_id: userId });
        if (claimErr) continue; // already claimed by another run
        const { data: u } = await db.auth.admin.getUserById(userId);
        const to = u?.user?.email;
        if (!to) continue; // no address: keep the claim, nothing to retry
        const unsub = unsubscribeUrl(publicEnv.appUrl, userId);
        const mail = recapEmail(recap, org.name, publicEnv.appUrl, unsub);
        const ok = await sendEmail(to, mail.subject, mail.text, mail.html, [
          { Name: 'List-Unsubscribe', Value: `<${unsub}>` },
          { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
        ]);
        if (ok) sent++;
        else { failed++; await db.from('recap_emails').delete().eq('org_id', org.id).eq('week_start', weekStart).eq('user_id', userId); }
      }
    } catch (e) {
      failed++;
      await reportError('cron', 'weekly-recap', e);
    }
  }
  return { sent, failed };
}

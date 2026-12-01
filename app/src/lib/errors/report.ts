import 'server-only';
// Records errors (grouped) and emails the founder about new ones (ALERT_EMAIL; at most hourly per error).
// Messages are scrubbed: no emails, long numbers, tokens or query strings are stored.
import { createHash } from 'node:crypto';
import { adminClient } from '@/lib/supabase/admin';
import { sendEmail, escapeHtml } from '@/lib/email/send';
import { scrub } from './scrub';
export { scrub, isAdmin } from './scrub';

export async function reportError(kind: string, route: string | null, err: unknown, digest?: string): Promise<void> {
  try {
    const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? 'unknown');
    const message = scrub(raw.split('\n')[0] || 'unknown');
    const path = route ? route.split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id').slice(0, 200) : null;
    const signature = createHash('sha256').update(`${kind}|${path}|${message}`).digest('hex');
    const { data: alert } = await adminClient().rpc('record_app_error', { p_signature: signature, p_kind: kind, p_route: path ?? '', p_message: message, p_digest: digest ?? '' });
    const to = process.env.ALERT_EMAIL;
    if (alert && to) {
      await sendEmail(to, `MiseView error: ${message.slice(0, 80)}`,
        `Where: ${kind} ${path ?? ''}\nWhat: ${message}\n\nSee all errors: ${process.env.NEXT_PUBLIC_APP_URL}/admin/errors`,
        `<p><strong>Where:</strong> ${escapeHtml(`${kind} ${path ?? ''}`)}<br><strong>What:</strong> ${escapeHtml(message)}</p><p><a href="${process.env.NEXT_PUBLIC_APP_URL}/admin/errors">See all errors</a></p>`);
    }
  } catch {
    // Reporting must never break the page.
  }
}


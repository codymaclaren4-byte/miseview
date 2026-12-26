// The Monday recap email: the same recap as the Overview card, as plain text and simple HTML.
// Pure (no I/O). Everything from the restaurant (names, dish names) is escaped in the HTML.
import type { Recap } from '@/core/recap';
import { formatDate, formatMoney, formatPct } from '@/core/format';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const short = (iso: string) => formatDate(iso, { month: 'short', day: 'numeric' });
const DISCLAIMER = 'Figures are estimates based on the invoices, recipes and sales in MiseView when this was sent; if more come in for that week, the Overview updates. MiseView isn’t accounting, tax or financial advice.';

/** Subject, plain text and HTML for one restaurant's recap. `appUrl` has no trailing slash. */
export function recapEmail(r: Recap, orgName: string, appUrl: string, unsubscribeUrl: string) {
  const period = `${short(r.weekStart)} – ${short(r.weekEnd)}`;
  const subject = r.actualPct ? `${orgName}: food cost ${formatPct(r.actualPct)} last week (${period})` : `${orgName}: last week's recap (${period})`;
  const link = (href: string) => `${appUrl}${href}`;
  const footer = `You get this because you’re an owner or manager of ${orgName} in MiseView.`;

  const text = [
    `Your weekly recap for ${orgName}, ${period}`,
    '',
    r.headline,
    '',
    ...(r.items.length ? ['Where the money went:', ''] : []),
    ...r.items.flatMap((it, i) => [`${i + 1}. ${formatMoney(it.weekly, 'USD', 0)} a week: ${it.title}`, `   ${it.detail}`, `   ${link(it.href)}`, '']),
    ...r.savings.map((x) => `Good news: ${x.title} (saved about ${formatMoney(x.weekly, 'USD', 0)} last week).`),
    ...(r.savings.length ? [''] : []),
    ...r.notes.flatMap((n) => [n, '']),
    `Open MiseView: ${link('/')}`,
    '',
    '—',
    DISCLAIMER,
    footer,
    `Stop these emails: ${unsubscribeUrl} (or under Account & data).`,
  ].join('\n');

  const items = r.items.map((it) => `
      <tr><td style="padding:14px 0;border-top:1px solid #e4e0d8;vertical-align:top;width:96px;font:700 20px/1.1 Arial,sans-serif;color:#c0392b">${esc(formatMoney(it.weekly, 'USD', 0))}<div style="font:400 12px Arial,sans-serif;color:#6b7686">a week</div></td>
      <td style="padding:14px 0 14px 12px;border-top:1px solid #e4e0d8;vertical-align:top;font:15px/1.45 Arial,sans-serif;color:#0b1b33"><a href="${esc(link(it.href))}" style="color:#2675ff;font-weight:700;text-decoration:none">${esc(it.title)}</a><div style="color:#475467;font-size:14px;margin-top:4px">${esc(it.detail)}</div></td></tr>`).join('');
  const html = `<!doctype html><html><body style="margin:0;background:#f3f6fa;padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#fff;border-radius:12px;border:1px solid #e4e0d8">
  <tr><td style="background:#0b1b33;border-radius:12px 12px 0 0;padding:20px 24px;font:700 13px Arial,sans-serif;letter-spacing:.08em;color:#7faeff;text-transform:uppercase">MiseView · Weekly recap
    <div style="font:700 22px/1.25 Arial,sans-serif;letter-spacing:0;color:#fff;text-transform:none;margin-top:6px">${esc(orgName)}</div>
    <div style="font:400 14px Arial,sans-serif;letter-spacing:0;color:#c7d2e3;text-transform:none;margin-top:2px">${esc(period)}</div></td></tr>
  <tr><td style="padding:20px 24px">
    <p style="margin:0 0 8px;font:15px/1.5 Arial,sans-serif;color:#0b1b33">${esc(r.headline)}</p>
    ${r.items.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px">${items}</table>` : ''}
    ${r.savings.map((x) => `<p style="margin:12px 0 0;font:14px/1.45 Arial,sans-serif;color:#1a5fdb"><strong>Good news:</strong> ${esc(x.title)} (saved about ${esc(formatMoney(x.weekly, 'USD', 0))} last week).</p>`).join('')}
    ${r.notes.map((n) => `<p style="margin:12px 0 0;font:13px/1.45 Arial,sans-serif;color:#6b7686">${esc(n)}</p>`).join('')}
    <p style="margin:20px 0 0"><a href="${esc(link('/'))}" style="display:inline-block;background:#2675ff;color:#fff;font:700 14px Arial,sans-serif;padding:11px 18px;border-radius:8px;text-decoration:none">Open MiseView</a></p>
  </td></tr>
  <tr><td style="padding:16px 24px;border-top:1px solid #e4e0d8;font:12px/1.5 Arial,sans-serif;color:#6b7686">${esc(DISCLAIMER)}<br>${esc(footer)} <a href="${esc(unsubscribeUrl)}" style="color:#6b7686">Stop these emails</a> or change it under Account &amp; data.</td></tr>
</table></body></html>`;
  return { subject, text, html };
}

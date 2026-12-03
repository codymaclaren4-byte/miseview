import 'server-only';
// Transactional email through Postmark (POSTMARK_SERVER_TOKEN + EMAIL_FROM). Until those are set, sending is
// skipped and callers show a copyable link instead. Never log addresses or message bodies.

export function emailReady(): boolean {
  return !!process.env.POSTMARK_SERVER_TOKEN && /@/.test(process.env.EMAIL_FROM ?? '');
}

export async function sendEmail(to: string, subject: string, text: string, html: string, extraHeaders: { Name: string; Value: string }[] = []): Promise<boolean> {
  if (!emailReady()) return false;
  try {
    const res = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Postmark-Server-Token': process.env.POSTMARK_SERVER_TOKEN! },
      body: JSON.stringify({ From: process.env.EMAIL_FROM, To: to, Subject: subject, TextBody: text, HtmlBody: html, MessageStream: 'outbound', ...(extraHeaders.length ? { Headers: extraHeaders } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error('email send failed', res.status);
    return res.ok;
  } catch (e) {
    console.error('email send failed', e instanceof Error ? e.name : '');
    return false;
  }
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

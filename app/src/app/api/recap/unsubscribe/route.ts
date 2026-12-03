import { NextResponse, type NextRequest } from 'next/server';
import { adminClient } from '@/lib/supabase/admin';
import { validUnsubscribe } from '@/lib/recap/unsubscribe';
import { reportError } from '@/lib/errors/report';

// "Stop these emails" link from the Monday recap. GET only shows a button (mail scanners open links, and that must not
// change anything); POST turns the email off, including one-click unsubscribe from the mail app (RFC 8058).
export const dynamic = 'force-dynamic';

const page = (body: string, status = 200) => new NextResponse(
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Weekly recap email · MiseView</title></head>
<body style="font:16px/1.5 Arial,sans-serif;background:#f3f6fa;color:#0b1b33;margin:0;padding:40px 16px"><main style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e3e8ef;border-radius:12px;padding:24px">${body}</main></body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } },
);
const BAD = '<h1 style="font-size:20px">This link doesn’t work</h1><p>It may be from an old email. You can turn the weekly recap email off under <strong>Account &amp; data</strong> in MiseView.</p>';

export async function GET(request: NextRequest) {
  const u = request.nextUrl.searchParams.get('u'), t = request.nextUrl.searchParams.get('t');
  if (!validUnsubscribe(u, t)) return page(BAD, 400);
  const action = `/api/recap/unsubscribe?u=${encodeURIComponent(u)}&t=${encodeURIComponent(t!)}`;
  return page(`<h1 style="font-size:20px">Stop the weekly recap email?</h1><p>You won’t get the Monday recap email any more. The recap stays on your Overview in MiseView.</p>
<form method="post" action="${action}"><button type="submit" style="background:#1f5bff;color:#fff;border:0;border-radius:8px;padding:11px 18px;font:700 15px Arial,sans-serif;cursor:pointer">Stop these emails</button></form>`);
}

export async function POST(request: NextRequest) {
  const u = request.nextUrl.searchParams.get('u'), t = request.nextUrl.searchParams.get('t');
  if (!validUnsubscribe(u, t)) return page(BAD, 400);
  const { error } = await adminClient().from('profiles').update({ weekly_recap_email: false }).eq('id', u);
  if (error) {
    await reportError('recap', 'unsubscribe', error);
    return page('<h1 style="font-size:20px">Something went wrong</h1><p>Please try again, or turn the email off under <strong>Account &amp; data</strong>.</p>', 500);
  }
  return page('<h1 style="font-size:20px">Done</h1><p>You won’t get the weekly recap email any more. You can turn it back on under <strong>Account &amp; data</strong> in MiseView.</p>');
}

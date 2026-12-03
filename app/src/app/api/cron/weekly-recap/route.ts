import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { sendDueRecaps } from '@/lib/recap/send';

// Scheduled job (netlify/functions/weekly-recap.mts calls this hourly): emails last week's recap on Monday morning
// in each restaurant's own time zone. Protected by CRON_SECRET. Works within ~22 seconds; the next hour continues.
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET ?? '';
  const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (secret.length < 32 || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  return NextResponse.json(await sendDueRecaps(Date.now() + 22_000));
}

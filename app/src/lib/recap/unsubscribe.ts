import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

// Signed "stop the recap email" links: the token proves the link came from us for that person, so turning the
// email off needs no sign-in (as email rules expect). It can only ever turn this one email off.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// EMAIL_LINK_SECRET (optional) keeps old links working when the Supabase secret key is rotated.
function sign(userId: string): string {
  const key = process.env.EMAIL_LINK_SECRET || process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error('EMAIL_LINK_SECRET or SUPABASE_SECRET_KEY must be set.');
  return createHmac('sha256', key).update(`recap-email-off:${userId}`).digest('base64url');
}

export function unsubscribeUrl(appUrl: string, userId: string): string {
  return `${appUrl}/api/recap/unsubscribe?u=${userId}&t=${sign(userId)}`;
}

export function validUnsubscribe(userId: string | null, token: string | null): userId is string {
  if (!userId || !token || !UUID.test(userId)) return false;
  const want = Buffer.from(sign(userId));
  const got = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

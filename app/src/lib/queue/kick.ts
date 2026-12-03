import 'server-only';
import { after } from 'next/server';

/**
 * Start reading queued work. On Netlify, app requests stop after ~60 s, so reading runs in the background function
 * (up to 15 minutes). Elsewhere (local), it runs after the response.
 */
export function kickQueue(local: () => Promise<unknown>) {
  const secret = process.env.CRON_SECRET ?? '';
  const base = process.env.DEPLOY_PRIME_URL || process.env.URL;
  if (process.env.NETLIFY === 'true' && base && secret.length >= 32) {
    after(async () => {
      try {
        await fetch(`${base}/.netlify/functions/ai-queue-background`, { method: 'POST', headers: { 'x-mv-queue-secret': secret }, signal: AbortSignal.timeout(10_000) });
      } catch (e) { console.error('could not start the reader; the 5-minute sweep will', e instanceof Error ? e.message : ''); }
    });
    return;
  }
  // On Netlify this fallback is cut off after ~60 s: say why reading may stall (the fix is setting CRON_SECRET).
  if (process.env.NETLIFY === 'true') console.error('Reading runs inside the request because CRON_SECRET is missing or under 32 characters; set it on Netlify.');
  after(local);
}

// Netlify BACKGROUND function (up to 15 minutes): reads queued invoices and recipe imports with AI.
// Bundled by scripts/build-worker.mjs into netlify/functions/ai-queue-background.mjs at build time.
// Called by the app after an upload and by the 5-minute sweep; requires the CRON_SECRET header.
import { timingSafeEqual } from 'node:crypto';
import { runQueues } from '@/lib/queue/run';

const ok = (given: string, secret: string) => secret.length >= 32 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));

const handler = async (req: Request) => {
  const secret = process.env.CRON_SECRET ?? '';
  if (!ok(req.headers.get('x-mv-queue-secret') ?? '', secret)) return new Response('unauthorized', { status: 401 });
  const more = await runQueues(13 * 60_000);
  // Still more to read: hand over to a fresh run (each run has its own 15-minute limit).
  if (more && process.env.URL) {
    await fetch(`${process.env.URL}/.netlify/functions/ai-queue-background`, { method: 'POST', headers: { 'x-mv-queue-secret': secret } }).catch(() => {});
  }
  return new Response('done');
};
export default handler;

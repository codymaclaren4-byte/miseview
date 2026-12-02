// Netlify scheduled function: every 5 minutes, wake the background reader so retries and interrupted reads
// continue even when nobody is using MiseView. Needs CRON_SECRET and URL (set by Netlify).
const handler = async () => {
  const base = process.env.DEPLOY_PRIME_URL || process.env.URL;
  const secret = process.env.CRON_SECRET ?? '';
  if (!base || secret.length < 32) return new Response('not configured', { status: 500 });
  const res = await fetch(`${base}/.netlify/functions/ai-queue-background`, { method: 'POST', headers: { 'x-mv-queue-secret': secret }, signal: AbortSignal.timeout(10_000) });
  return new Response(`worker ${res.status}`);
};
export default handler;

export const config = { schedule: '*/5 * * * *' };

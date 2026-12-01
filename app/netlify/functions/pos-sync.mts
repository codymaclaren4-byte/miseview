// Netlify scheduled function: every hour, ask the app to sync due POS connections.
// Needs env vars on Netlify: CRON_SECRET (same value the app uses) and URL (set by Netlify automatically).
const handler = async () => {
  const base = process.env.URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) return new Response('not configured', { status: 500 });
  const res = await fetch(`${base}/api/cron/pos-sync`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` } });
  return new Response(await res.text(), { status: res.status });
};

export default handler;

export const config = { schedule: '@hourly' };

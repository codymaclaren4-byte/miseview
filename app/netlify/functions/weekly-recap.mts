// Netlify scheduled function: every hour, email the weekly recap to restaurants where it's now Monday morning.
// Needs CRON_SECRET (same value the app uses) and URL (set by Netlify automatically).
const handler = async () => {
  const base = process.env.URL;
  const secret = process.env.CRON_SECRET ?? '';
  if (!base || secret.length < 32) return new Response('not configured', { status: 500 });
  const res = await fetch(`${base}/api/cron/weekly-recap`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(28_000) });
  return new Response(await res.text(), { status: res.status });
};

export default handler;

export const config = { schedule: '41 * * * *' };

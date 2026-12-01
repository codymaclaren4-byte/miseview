// Smoke test against the real STAGING Supabase project (never production).
// Creates two synthetic users, checks tenant isolation through the public API,
// then deletes everything it created. Reads keys from app/.env.local.
// Run: node supabase/tests/staging-smoke.mjs
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

const env = Object.fromEntries(
  readFileSync(new URL('../../app/.env.local', import.meta.url), 'utf8')
    .split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
);
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const PUB = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SECRET = env.SUPABASE_SECRET_KEY;
assert.ok(URL_ && PUB && SECRET, 'app/.env.local is missing values');
assert.ok(!/prod/i.test(URL_), 'refusing to run against something that looks like production');

const call = async (path, { key = PUB, token, method = 'GET', body } = {}) => {
  const headers = { apikey: key, 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${URL_}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
};

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message]); }
};

const tag = randomBytes(4).toString('hex');
const users = [];
const orgs = [];

async function makeUser(label) {
  const email = `smoke-${label}-${tag}@example.com`;
  const password = `Sm0ke-${randomBytes(12).toString('hex')}`;
  const r = await call('/auth/v1/admin/users', {
    key: SECRET, method: 'POST', body: { email, password, email_confirm: true, user_metadata: { full_name: `Smoke ${label}` } },
  });
  assert.equal(r.status, 200, `create user: ${r.status} ${JSON.stringify(r.data)}`);
  users.push(r.data.id);
  const s = await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  assert.equal(s.status, 200, `sign in: ${s.status}`);
  return { id: r.data.id, token: s.data.access_token };
}

try {
  const a = await makeUser('a');
  const b = await makeUser('b');

  await check('profile created on signup', async () => {
    const r = await call(`/rest/v1/profiles?select=full_name&id=eq.${a.id}`, { token: a.token });
    assert.deepEqual(r.data, [{ full_name: 'Smoke a' }]);
  });

  let orgA;
  await check('create_organization works for a signed-in user', async () => {
    const r = await call('/rest/v1/rpc/create_organization', { token: a.token, method: 'POST', body: { p_name: 'Smoke Bistro (synthetic)', p_location_name: 'Main' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    orgA = r.data; orgs.push(orgA);
  });
  const orgB = (await call('/rest/v1/rpc/create_organization', { token: b.token, method: 'POST', body: { p_name: 'Smoke Diner (synthetic)', p_location_name: 'Main' } })).data;
  orgs.push(orgB);

  await check('owner sees own org, location, subscription awaiting the card-required trial', async () => {
    const o = await call(`/rest/v1/organizations?select=name&id=eq.${orgA}`, { token: a.token });
    assert.equal(o.data.length, 1);
    const s = await call(`/rest/v1/subscriptions?select=status,plan_code&org_id=eq.${orgA}`, { token: a.token });
    assert.deepEqual(s.data, [{ status: 'incomplete', plan_code: 'standard' }]);
  });

  await check('other restaurant sees nothing of org A', async () => {
    for (const [t, col] of [['organizations', 'id'], ['locations', 'org_id'], ['memberships', 'org_id'], ['subscriptions', 'org_id'], ['audit_log', 'org_id'], ['invitations', 'org_id']]) {
      const r = await call(`/rest/v1/${t}?select=*&${col}=eq.${orgA}`, { token: b.token });
      assert.equal(r.status, 200, `${t}: ${r.status}`);
      assert.equal(r.data.length, 0, `${t} leaked`);
    }
  });

  await check('other restaurant cannot rename org A', async () => {
    await call(`/rest/v1/organizations?id=eq.${orgA}`, { token: b.token, method: 'PATCH', body: { name: 'pwned' } });
    const o = await call(`/rest/v1/organizations?select=name&id=eq.${orgA}`, { token: a.token });
    assert.equal(o.data[0].name, 'Smoke Bistro (synthetic)');
  });

  await check('other restaurant cannot add a location to org A', async () => {
    const r = await call('/rest/v1/locations', { token: b.token, method: 'POST', body: { org_id: orgA, name: 'Sneaky' } });
    assert.ok(r.status >= 400, `status ${r.status}`);
  });

  await check('signed-in user cannot change own subscription', async () => {
    const r = await call(`/rest/v1/subscriptions?org_id=eq.${orgA}`, { token: a.token, method: 'PATCH', body: { status: 'active' } });
    assert.ok(r.status >= 400, `status ${r.status}`);
  });

  await check('logged-out visitors are refused', async () => {
    for (const t of ['organizations', 'profiles', 'memberships', 'plans']) {
      const r = await call(`/rest/v1/${t}?select=*`);
      assert.ok(r.status === 401 || r.status === 403 || (r.status === 200 && r.data.length === 0), `${t}: ${r.status}`);
    }
  });

  await check('scanner limits callable by server only', async () => {
    const body = { p_client: 'a'.repeat(64), p_hour_limit: 5, p_day_limit: 15, p_global_day_scans: 300, p_daily_budget_usd: 15 };
    const anon = await call('/rest/v1/rpc/scanner_take_quota', { method: 'POST', body });
    assert.ok(anon.status >= 400, `anon status ${anon.status}`);
    const user = await call('/rest/v1/rpc/scanner_take_quota', { token: a.token, method: 'POST', body });
    assert.ok(user.status >= 400, `user status ${user.status}`);
    const server = await call('/rest/v1/rpc/scanner_take_quota', { key: SECRET, method: 'POST', body });
    assert.equal(server.status, 200, `server status ${server.status} ${JSON.stringify(server.data)}`);
    assert.equal(server.data, 'ok');
  });
} finally {
  // Organizations first: a sole owner's account can't be deleted while their org exists.
  for (const o of orgs.filter(Boolean)) {
    const r = await call(`/rest/v1/organizations?id=eq.${o}`, { key: SECRET, method: 'DELETE' });
    if (r.status >= 300) results.push(['FAIL', `cleanup org ${o}`, `${r.status} ${JSON.stringify(r.data)}`]);
  }
  for (const u of users) {
    const r = await call(`/auth/v1/admin/users/${u}`, { key: SECRET, method: 'DELETE' });
    if (r.status >= 300) results.push(['FAIL', `cleanup user ${u}`, `${r.status} ${JSON.stringify(r.data)}`]);
  }
  // Note: the scanner check adds 1 to today's public-scanner scan count (harmless on staging).
  results.push(['INFO', `cleaned up ${orgs.length} orgs, ${users.length} users`]);
}

for (const r of results) console.log(r.join('  '));
process.exit(results.some((r) => r[0] === 'FAIL') ? 1 : 0);

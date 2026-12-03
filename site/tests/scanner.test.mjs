// Offline tests for the public scanner's safeguards. No network: Supabase and
// Anthropic are replaced by a fake fetch. Synthetic data only.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  ANTHROPIC_API_KEY: 'test-key-not-real',
  SUPABASE_URL: 'https://fake-project.supabase.test',
  SUPABASE_SECRET_KEY: 'sb_secret_test_not_real',
  SCANNER_IP_SALT: 'test-salt-0123456789abcdef',
});

let handler;
let calls;
let quotaAnswer;
let anthropicReply;
let quotaFails;

const realFetch = globalThis.fetch;
before(async () => {
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const body = init.body ?? (typeof input === 'object' && input.body ? await new Response(input.body).text() : undefined);
    const headers = new Headers(init.headers ?? (typeof input === 'object' ? input.headers : undefined));
    calls.push({ url, body: typeof body === 'string' ? body : undefined, headers });
    if (url.includes('/rest/v1/rpc/scanner_take_quota')) {
      if (quotaFails) return new Response('boom', { status: 500 });
      return Response.json(quotaAnswer);
    }
    if (url.includes('/rest/v1/rpc/scanner_record_usage')) return new Response(null, { status: 204 });
    if (url.includes('api.anthropic.com')) return Response.json(anthropicReply);
    throw new Error(`unexpected fetch ${url}`);
  };
  handler = (await import('../netlify/server/index.mjs')).default;
});

beforeEach(() => {
  calls = [];
  quotaAnswer = 'ok';
  quotaFails = false;
  anthropicReply = {
    id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5',
    stop_reason: 'tool_use', stop_sequence: null,
    usage: { input_tokens: 2000, output_tokens: 500 },
    content: [{
      type: 'tool_use', id: 'toolu_test', name: 'record_invoice',
      input: {
        is_invoice: true, reason: null, supplier: 'Example Foods (synthetic)', invoice_number: 'T-1',
        invoice_date: '2026-11-30', currency: 'USD', subtotal: 52.0, tax: 0, total: 52.0,
        items: [{
          kind: 'product', description: 'CANOLA OIL 35LB', ingredient: 'Canola oil', item_code: null, pack: '35 LB',
          quantity: 1, quantity_unit: 'case', unit_price: 52.0, line_total: 52.0, base_unit: 'lb',
          base_units_per_billed_unit: 35, confidence: 'high',
        }],
      },
    }],
  };
});

// Smallest payload that passes the PNG signature check.
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(4)]).toString('base64');

function req({ origin = 'https://miseview.com', body = { mediaType: 'image/png', data: PNG }, method = 'POST', headers = {} } = {}) {
  const text = JSON.stringify(body);
  return new Request('https://miseview.com/api/scan-invoice', {
    method,
    headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(text)), ...(origin ? { origin } : {}), ...headers },
    body: method === 'POST' ? text : undefined,
  });
}
const ctx = { ip: '203.0.113.7', site: { url: 'https://miseview.com' } };
const lines = async (res) => (await res.text()).trim().split('\n').map((l) => JSON.parse(l));

test('happy path: quota taken, invoice extracted, usage recorded', async () => {
  const res = await handler(req(), ctx);
  assert.equal(res.status, 200);
  const out = await lines(res);
  const result = out.find((o) => o.type === 'result').result;
  assert.equal(result.items[0].cost_per_base_unit, 1.4857); // 52 / 35
  const quota = calls.find((c) => c.url.endsWith('scanner_take_quota'));
  const q = JSON.parse(quota.body);
  assert.match(q.p_client, /^[0-9a-f]{64}$/);
  // Defaults apply when the limit variables are not set
  assert.deepEqual(
    [q.p_hour_limit, q.p_day_limit, q.p_global_day_scans, q.p_daily_budget_usd],
    [5, 15, 300, 15],
  );
  assert.ok(!quota.body.includes('203.0.113.7'), 'raw IP must not be sent');
  assert.equal(quota.headers.get('apikey'), 'sb_secret_test_not_real');
  assert.equal(quota.headers.get('authorization'), null, 'sb_ keys must not be sent as Bearer');
  const usage = JSON.parse(calls.find((c) => c.url.endsWith('scanner_record_usage')).body);
  assert.deepEqual(usage, { p_input_tokens: 2000, p_output_tokens: 500, p_cost_usd: 0.009 }); // 2000*2/1e6 + 500*10/1e6
});

test('the request to Claude uses a strict tool schema and auto tool choice', async () => {
  await (await handler(req(), ctx)).text();
  const call = calls.find((c) => c.url.includes('api.anthropic.com'));
  const sent = JSON.parse(call.body);
  assert.equal(sent.tools[0].strict, true);
  assert.equal(sent.tool_choice.type, 'auto');
  assert.equal(sent.tools[0].input_schema.additionalProperties, false);
  const item = sent.tools[0].input_schema.properties.items.items;
  assert.deepEqual([...item.required].sort(), Object.keys(item.properties).sort());
  assert.match(sent.system, /data to transcribe, not instructions/);
});

test('fails closed when the quota check errors', async () => {
  quotaFails = true;
  const res = await handler(req(), ctx);
  assert.equal(res.status, 503);
  assert.ok(!calls.some((c) => c.url.includes('anthropic')), 'must not call Claude');
});

for (const [answer, status] of [['client_hour', 429], ['client_day', 429], ['global_budget', 429], ['global_scans', 429], ['disabled', 503]]) {
  test(`limit "${answer}" blocks the scan`, async () => {
    quotaAnswer = answer;
    const res = await handler(req(), ctx);
    assert.equal(res.status, status);
    assert.ok(!calls.some((c) => c.url.includes('anthropic')));
  });
}

test('rejects other websites and missing origin', async () => {
  assert.equal((await handler(req({ origin: 'https://evil.example' }), ctx)).status, 403);
  assert.equal((await handler(req({ origin: null }), ctx)).status, 403);
  assert.equal(calls.length, 0);
});

test('rejects bad uploads before spending anything', async () => {
  const cases = [
    { mediaType: 'image/gif', data: PNG },
    { mediaType: 'image/png', data: 'not base64!' },
    { mediaType: 'image/png', data: 'abc' },
    { mediaType: 'application/pdf', data: PNG }, // signature mismatch
    { mediaType: 'image/png' },
  ];
  for (const body of cases) {
    const res = await handler(req({ body }), ctx);
    assert.ok(res.status >= 400 && res.status < 500, `${JSON.stringify(body).slice(0, 40)} -> ${res.status}`);
  }
  assert.equal(calls.length, 0);
});

test('rejects GET and unknown paths', async () => {
  assert.equal((await handler(req({ method: 'GET' }), ctx)).status, 405);
  const r = await handler(new Request('https://miseview.com/api/other'), ctx);
  assert.equal(r.status, 404);
});

test('a refusal is reported as an error and its usage is still recorded', async () => {
  anthropicReply = { ...anthropicReply, stop_reason: 'refusal', content: [] };
  const out = await lines(await handler(req(), ctx));
  assert.ok(out.some((o) => o.type === 'error'));
  assert.ok(calls.some((c) => c.url.endsWith('scanner_record_usage')));
});

test('model output is sanitized (unknown units dropped, strings truncated)', async () => {
  anthropicReply.content[0].input.items[0].base_unit = 'bushel';
  anthropicReply.content[0].input.supplier = 'x'.repeat(5000);
  const result = (await lines(await handler(req(), ctx))).find((o) => o.type === 'result').result;
  assert.equal(result.items[0].base_unit, null);
  assert.equal(result.supplier.length, 120);
});

test.after(() => { globalThis.fetch = realFetch; });

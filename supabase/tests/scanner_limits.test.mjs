// Public scanner rate limits and spending cap.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as, sha256 } from './harness.mjs';

let db;
before(async () => { db = await freshDb(); });

const take = (tx, client, { hour = 5, day = 15, scans = 300, budget = 15 } = {}) =>
  tx.query('select public.scanner_take_quota($1, $2, $3, $4, $5) as r', [client, hour, day, scans, budget]).then((x) => x.rows[0].r);

test('only the server can call the scanner quota functions', async () => {
  for (const who of ['anon']) {
    await assert.rejects(as(db, who, (tx) => take(tx, sha256('x'))), /permission denied/);
    await assert.rejects(as(db, who, (tx) => tx.query('select public.scanner_record_usage(1, 1, 0.01)')), /permission denied/);
    await assert.rejects(as(db, who, (tx) => tx.query('select * from private.scanner_spend')), /permission denied/);
  }
  const user = '00000000-0000-0000-0000-000000000001';
  await assert.rejects(as(db, user, (tx) => take(tx, sha256('x'))), /permission denied/);
});

test('per-visitor hourly limit', async () => {
  const c = sha256('visitor-1');
  const results = [];
  for (let i = 0; i < 6; i++) results.push(await as(db, 'service', (tx) => take(tx, c)));
  assert.deepEqual(results, ['ok', 'ok', 'ok', 'ok', 'ok', 'client_hour']);
});

test('per-visitor daily limit', async () => {
  const c = sha256('visitor-2');
  const results = [];
  for (let i = 0; i < 4; i++) results.push(await as(db, 'service', (tx) => take(tx, c, { hour: 100, day: 3 })));
  assert.deepEqual(results, ['ok', 'ok', 'ok', 'client_day']);
});

test('rejected requests do not count toward the global scan total', async () => {
  const spend = await db.query('select scans from private.scanner_spend');
  assert.equal(spend.rows[0].scans, 8); // 5 + 3 successful scans above
});

test('global daily scan cap', async () => {
  const r = await as(db, 'service', (tx) => take(tx, sha256('visitor-3'), { scans: 8 }));
  assert.equal(r, 'global_scans');
});

test('global daily dollar budget, based on recorded usage', async () => {
  await as(db, 'service', (tx) => tx.query('select public.scanner_record_usage(1000000, 100000, 2.5)'));
  const ok = await as(db, 'service', (tx) => take(tx, sha256('visitor-4'), { budget: 3 }));
  assert.equal(ok, 'ok');
  await as(db, 'service', (tx) => tx.query('select public.scanner_record_usage(250000, 50000, 1.0)'));
  const blocked = await as(db, 'service', (tx) => take(tx, sha256('visitor-5'), { budget: 3 }));
  assert.equal(blocked, 'global_budget');
  const s = (await db.query('select input_tokens::int, output_tokens::int, cost_usd::text from private.scanner_spend')).rows[0];
  assert.deepEqual(s, { input_tokens: 1250000, output_tokens: 150000, cost_usd: '3.500000' });
});

test('budget of zero turns the scanner off', async () => {
  const r = await as(db, 'service', (tx) => take(tx, sha256('visitor-6'), { budget: 0 }));
  assert.equal(r, 'disabled');
});

test('client id must be a sha256 hex digest (raw IPs are rejected)', async () => {
  await assert.rejects(as(db, 'service', (tx) => take(tx, '203.0.113.9')), /invalid client id/);
});

// Error log on the real STAGING database: errors are grouped by signature and scrubbed. Synthetic; cleaned up.
import { createHash } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { loadEnv } from './staging-env';

loadEnv();
const marker = `inttest${Math.random().toString(36).replace(/[0-9.]/g, "").slice(0, 8)}`;
async function admin() { const { adminClient } = await import('@/lib/supabase/admin'); return adminClient(); }
afterAll(async () => { await (await admin()).from('app_errors').delete().like('message', `%${marker}%`); });

describe('error log (staging)', () => {
  it('records, groups repeats, and never stores personal data', async () => {
    const { reportError } = await import('@/lib/errors/report');
    const err = new Error(`${marker} failed for someone@example.test`);
    await reportError('test', '/invoices/123e4567-e89b-12d3-a456-426614174000?x=1', err);
    await reportError('test', '/invoices/223e4567-e89b-12d3-a456-426614174000?y=2', err);
    const { data } = await (await admin()).from('app_errors').select('route, message, occurrences').like('message', `%${marker}%`);
    expect(data).toHaveLength(1);
    expect(data![0]).toMatchObject({ route: '/invoices/:id', occurrences: 2 });
    expect(data![0].message).not.toContain('example.test');
    expect(createHash('sha256')).toBeTruthy();
  });
});

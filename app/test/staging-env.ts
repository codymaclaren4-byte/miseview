// Loads app/.env.local for integration tests against the STAGING project (never production).
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export function loadEnv() {
  const text = readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line);
    if (m && m[2].trim() && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  if (/prod/i.test(url)) throw new Error('Refusing to run integration tests against production.');
  return { url, pub: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, secret: process.env.SUPABASE_SECRET_KEY! };
}

export async function makeUser(label: string) {
  const { url, pub, secret } = loadEnv();
  const admin = createClient(url, secret, { auth: { persistSession: false } });
  const email = `int-${label}-${randomBytes(4).toString('hex')}@example.com`;
  const password = `Int-${randomBytes(12).toString('hex')}A1`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `Integration ${label} (synthetic)` } });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`);
  const client = createClient(url, pub, { auth: { persistSession: false } });
  const { error: signErr } = await client.auth.signInWithPassword({ email, password });
  if (signErr) throw new Error(`signIn failed: ${signErr.message}`);
  return { id: data.user.id, client };
}

export async function cleanup(orgIds: string[], userIds: string[]) {
  const { url, secret } = loadEnv();
  const admin = createClient(url, secret, { auth: { persistSession: false } });
  for (const org of orgIds) {
    const { data: invs } = await admin.from('invoices').select('id').eq('org_id', org);
    for (const inv of invs ?? []) {
      const { data: files } = await admin.storage.from('invoices').list(`${org}/${inv.id}`);
      if (files?.length) await admin.storage.from('invoices').remove(files.map((f) => `${org}/${inv.id}/${f.name}`));
    }
    await admin.from('organizations').delete().eq('id', org);
  }
  for (const u of userIds) await admin.auth.admin.deleteUser(u);
}

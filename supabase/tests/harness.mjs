// Local test database: Postgres (PGlite, in-process) with a minimal stand-in for
// the parts of Supabase our migrations depend on: roles, auth.users, auth.uid(),
// the extensions schema with pgcrypto, and Supabase's default grants.
// The real Supabase behaviour is re-checked on the staging project.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', 'migrations');

const SUPABASE_STUB = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema extensions;
create extension pgcrypto schema extensions;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
-- Minimal Supabase Storage stand-in (buckets + objects with RLS).
create schema storage;
create table storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text not null,
  owner uuid default nullif(current_setting('request.jwt.claim.sub', true), '')::uuid,
  unique (bucket_id, name)
);
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
grant select on storage.buckets to authenticated, service_role;
grant usage on schema auth, extensions, public to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
-- Older Supabase projects grant everything in public to anon/authenticated by default
-- (migrations must revoke); newer ones grant nothing (migrations must grant).
-- MISEVIEW_DB_DEFAULTS=legacy simulates the old behaviour; the default simulates the new.
${process.env.MISEVIEW_DB_DEFAULTS === 'legacy' ? `
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;` : ''}
`;

export async function freshDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_STUB);
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    try {
      await db.exec(readFileSync(join(migrationsDir, f), 'utf8'));
    } catch (e) {
      throw new Error(`Migration ${f} failed: ${e.message}`);
    }
  }
  return db;
}

export async function createUser(db, email, { confirmed = true, name = null } = {}) {
  const id = randomUUID();
  await db.query(
    'insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ($1, $2, $3, $4)',
    [id, email, confirmed ? new Date() : null, name ? { full_name: name } : {}],
  );
  return id;
}

// Runs fn inside a transaction as the given Supabase role / user, then rolls back
// nothing: changes persist unless fn throws. Returns fn's result.
export async function as(db, who, fn) {
  return db.transaction(async (tx) => {
    if (who === 'anon') {
      await tx.exec('set local role anon');
    } else if (who === 'service') {
      await tx.exec('set local role service_role');
    } else {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [who]);
      await tx.exec('set local role authenticated');
    }
    return fn(tx);
  });
}

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');

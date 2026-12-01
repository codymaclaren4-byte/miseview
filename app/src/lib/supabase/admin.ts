import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { publicEnv } from '@/lib/env';
import type { Database } from './database.types';

// Service-role client: bypasses row-level security. Server-only, and only for work
// the server has already authorized (e.g. writing AI extraction results for an
// invoice the signed-in user just submitted). Never import this from client code.
let admin: ReturnType<typeof createClient<Database>> | null = null;

export function adminClient() {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error('SUPABASE_SECRET_KEY is not set.');
  admin ??= createClient<Database>(publicEnv.supabaseUrl, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return admin;
}

'use client';

import { createBrowserClient } from '@supabase/ssr';
import { publicEnv } from '@/lib/env';
import type { Database } from './database.types';

// Browser client (publishable key only). Used for direct uploads to private storage,
// which row-level security limits to the user's own in-progress invoice folder.
export function browserClient() {
  return createBrowserClient<Database>(publicEnv.supabaseUrl, publicEnv.supabaseKey);
}

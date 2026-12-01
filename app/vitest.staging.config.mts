import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Integration tests against the STAGING Supabase project, using app/.env.local.
// They create synthetic users/orgs and delete them afterwards. Live AI tests run only
// when RUN_LIVE_AI=1 (they spend a few cents).
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'server-only': fileURLToPath(new URL('./test/server-only-stub.ts', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.int.test.ts'],
    testTimeout: 300_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});

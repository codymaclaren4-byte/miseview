import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Unit tests (no network). Staging integration tests: vitest.staging.config.mts.
const shared = {
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // 'server-only' throws outside React Server Components; tests run on the server anyway.
      'server-only': fileURLToPath(new URL('./test/server-only-stub.ts', import.meta.url)),
    },
  },
};

export default defineConfig({
  ...shared,
  test: { include: ['src/**/*.test.ts'] },
});

// Bundles the AI reading worker for Netlify (a background function runs outside Next.js, so it's built separately).
// 'server-only' is a Next.js guard; outside Next it's replaced by an empty module. sharp (native) stays external.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
await build({
  entryPoints: [`${root}netlify/functions-src/ai-queue-background.ts`],
  outfile: `${root}netlify/functions/ai-queue-background.mjs`,
  bundle: true, platform: 'node', format: 'esm', target: 'node22',
  tsconfig: `${root}tsconfig.json`,
  alias: { 'server-only': `${root}test/server-only-stub.ts` },
  external: ['sharp'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
});
console.log('worker bundled');

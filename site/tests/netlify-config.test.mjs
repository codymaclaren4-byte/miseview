// The root netlify.toml (used when the Netlify site is linked to the repository without a base directory) must match
// site/netlify.toml apart from its header comment and the `base = "site"` line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const strip = (s) => s.split('\n').filter((l) => !l.startsWith('#') && !/^\s*base\s*=/.test(l)).join('\n').trim();

test('root netlify.toml mirrors site/netlify.toml and points at the site folder', () => {
  const root = read('../../netlify.toml');
  assert.match(root, /^\[build\]\n\s*base = "site"$/m);
  assert.equal(strip(root), strip(read('../netlify.toml')));
});

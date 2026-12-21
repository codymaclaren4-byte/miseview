// Website translations: the generator may only change text. Offline, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { renderPage, unitsOf, idOf, decode, PAGES, LANGS, problems } from '../tools/i18n.mjs';

const pub = (p) => readFileSync(new URL(`../public/${p}.html`, import.meta.url), 'utf8');
// entities are written back as characters (e.g. &mdash; → —); compare with them decoded, except the markup-significant ones
const flat = (s) => s.replace(/&(?!(amp|lt|gt|quot);)(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m) => decode(m));

test('with English as the "translation", every page comes out unchanged (only text is ever touched)', () => {
  for (const p of PAGES) {
    const html = pub(p);
    const tr = Object.fromEntries(unitsOf(html).map((u) => [idOf(u.text), { t: u.text }]));
    // whitespace inside a translated run is normalised to single spaces; compare with that applied to both sides
    const sq = (s) => flat(s).replace(/[ \t\r\n]+/g, ' ');
    assert.equal(sq(renderPage(html, p, 'es', tr, { raw: true })), sq(html), `page ${p} changed`);
  }
});

test('the checks catch lost markup, changed numbers and untranslated text', () => {
  assert.deepEqual(problems('Pay <1>$179</1> a month', 'Pague <1>$179</1> al mes', 'es'), []);
  assert.match(problems('Pay <1>$179</1> a month', 'Pague $179 al mes', 'es').join(), /markers differ/);
  assert.match(problems('Pay <1>$179</1> a month', 'Pague <1>$197</1> al mes', 'es').join(), /numbers differ/);
  assert.match(problems('Know your costs today', 'Know your costs today', 'es').join(), /identical/);
  assert.match(problems('<1>Bold <2>link</2></1>', '<1>Negrita <2>enlace</1></2>', 'es').join(), /nested/);
});

for (const lang of Object.keys(LANGS)) {
  test(`${lang}: every piece of text on every page has a valid translation`, (t) => {
    const f = new URL(`../i18n/${lang}.json`, import.meta.url);
    if (!existsSync(f)) return t.skip('not translated yet');
    const tr = JSON.parse(readFileSync(f, 'utf8'));
    for (const p of PAGES) for (const u of unitsOf(pub(p))) {
      const e = tr[idOf(u.text)];
      assert.ok(e, `${lang}: missing translation for "${u.text.slice(0, 80)}" (${p})`);
      assert.deepEqual(problems(u.text, e.t, lang, e.same === true), [], `${lang}: "${u.text.slice(0, 80)}"`);
    }
  });
}

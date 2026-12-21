// One-off: adds the language menu (header + mobile menu) and hreflang tags to the English pages. Safe to re-run.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const TRANSLATED = new Set(['index', 'product', 'pricing', 'restaurants', 'demo', 'faq', 'about', 'security', 'contact', 'enquiry', 'thanks', '404']);
const LANGS = [['en', 'en', 'English', 'EN'], ['es', 'es', 'Español', 'ES'], ['fr', 'fr', 'Français', 'FR'], ['zh', 'zh-Hans', '中文', '中文']];
const dir = new URL('../public/', import.meta.url);
for (const f of readdirSync(dir).filter((f) => f.endsWith('.html'))) {
  const page = f.replace(/\.html$/, '');
  if (page === 'login' || page === 'signup') continue;     // only redirect to the app
  let s = readFileSync(new URL(f, dir), 'utf8');
  if (s.includes('class="lang-menu"')) continue;
  const path = page === 'index' ? '/' : `/${page}`;
  // the same page in each language; pages that stay English (Terms, Privacy) point at each language's homepage
  const href = (l) => (l === 'en' ? path : TRANSLATED.has(page) ? `/${l}${path === '/' ? '/' : path}` : `/${l}/`);
  const items = LANGS.map(([l, hl, name]) => `<li><a href="${href(l)}" hreflang="${hl}" lang="${hl}" translate="no" data-lang-link="${l}"${l === 'en' ? ' aria-current="true"' : ''}>${name}</a></li>`).join('');
  const menu = `<details class="lang-menu"><summary aria-label="Language: English"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg><span data-lang-current translate="no">EN</span></summary><ul>${items}</ul></details>`;
  s = s.replace('<div class="nav-actions">', `<div class="nav-actions">\n      ${menu}`);
  const mobile = `<nav class="mobile-lang" aria-label="Language">${LANGS.map(([l, hl, name]) => `<a href="${href(l)}" hreflang="${hl}" lang="${hl}" translate="no" data-lang-link="${l}"${l === 'en' ? ' aria-current="true"' : ''}>${name}</a>`).join('')}</nav>\n  <div class="mobile-actions">`;
  s = s.replace('  <div class="mobile-actions">', mobile);
  if (TRANSLATED.has(page) && page !== '404') {
    const abs = (l) => `https://miseview.com${l === 'en' ? path : `/${l}${path === '/' ? '/' : path}`}`;
    const alts = LANGS.map(([l, hl]) => `<link rel="alternate" hreflang="${hl}" href="${abs(l)}">`).join('\n') + `\n<link rel="alternate" hreflang="x-default" href="${abs('en')}">`;
    s = s.replace(/(<link rel="canonical"[^>]*>)/, `$1\n${alts}`);
  }
  if (!s.includes('class="lang-menu"') || !s.includes('class="mobile-lang"')) throw new Error(`${f}: menu not inserted`);
  writeFileSync(new URL(f, dir), s);
  console.log('menu added:', f);
}

#!/usr/bin/env node
// MiseView website translations: English pages in public/ are the source; translated copies are generated into
// public/es, public/fr and public/zh. Only text changes: every tag, attribute, script and style stays byte-for-byte
// the same, so layout, analytics, forms and the content security policy keep working.
//
//   node tools/i18n.mjs extract   writes i18n/source.json: every translatable piece of text, once
//   node tools/i18n.mjs build     writes the translated pages (fails on any missing or broken translation)
//   node tools/i18n.mjs check     validates i18n/<lang>.json against source.json without writing pages
//
// A "unit" is a run of text with its inline markup masked as numbered markers: <1>bold</1>, <2/> for a line break.
// Translators must keep every marker; the original tags (with their attributes) are put back from each page.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUB = join(ROOT, 'public');
const I18N = join(ROOT, 'i18n');
export const LANGS = { es: 'Español', fr: 'Français', de: 'Deutsch', it: 'Italiano', pt: 'Português', ru: 'Русский', uk: 'Українська', hi: 'हिन्दी', vi: 'Tiếng Việt', tl: 'Tagalog', th: 'ไทย', ja: '日本語', ko: '한국어', zh: '中文', sw: 'Kiswahili', ar: 'العربية', el: 'Ελληνικά', am: 'አማርኛ', he: 'עברית' };
export const HTML_LANG = { en: 'en', es: 'es', fr: 'fr', de: 'de', it: 'it', pt: 'pt-BR', ru: 'ru', uk: 'uk', hi: 'hi', vi: 'vi', tl: 'tl', th: 'th', ja: 'ja', ko: 'ko', zh: 'zh-Hans', sw: 'sw', ar: 'ar', el: 'el', am: 'am', he: 'he' };
// Languages written right to left.
export const RTL = new Set(['ar', 'he']);
const CODE = { es: 'ES', fr: 'FR', de: 'DE', it: 'IT', pt: 'PT', ru: 'RU', uk: 'UK', hi: 'HI', vi: 'VI', tl: 'TL', th: 'TH', ja: 'JA', ko: 'KO', zh: '中文', sw: 'SW', ar: 'AR', el: 'EL', am: 'AM', he: 'HE' };
// Written by hand, not by a translator: shown next to links to the English-only Terms and Privacy pages.
const IN_ENGLISH = { es: '(en inglés)', fr: '(en anglais)', de: '(auf Englisch)', it: '(in inglese)', pt: '(em inglês)', ru: '(на английском)', uk: '(англійською)', tl: '(sa Ingles)', ko: '(영어)', hi: '(अंग्रेज़ी में)', vi: '(bằng tiếng Anh)', th: '(ภาษาอังกฤษ)', ja: '（英語）', zh: '（英文）', sw: '(kwa Kiingereza)', ar: '(بالإنجليزية)', el: '(στα αγγλικά)', am: '(በእንግሊዝኛ)', he: '(באנגלית)' };
// Pages that are translated. Terms and Privacy stay English (legal text); login/signup only redirect to the app.
export const PAGES = ['index', 'product', 'tour', 'pricing', 'restaurants', 'demo', 'faq', 'about', 'security', 'contact', 'enquiry', 'thanks', '404'];
const PAGE_PATHS = new Set(PAGES.filter((p) => p !== 'index' && p !== '404').map((p) => '/' + p));

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const INLINE = new Set(['a', 'abbr', 'b', 'br', 'code', 'data', 'em', 'i', 'mark', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 's', 'wbr', 'q', 'kbd', 'bdi', 'cite']);
const OPAQUE = new Set(['script', 'style', 'svg', 'noscript', 'template', 'textarea']);
const TEXT_ATTRS = new Set(['alt', 'title', 'aria-label', 'placeholder', 'data-required', 'data-success']);
const META_TEXT = /^(description|og:title|og:description|og:image:alt|twitter:title|twitter:description)$/;

/* ---------------- entities ---------------- */
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', times: '×', middot: '·', rarr: '→', larr: '←', minus: '−', copy: '©', reg: '®', trade: '™', deg: '°', bull: '•', thinsp: ' ', zwj: '‍', le: '≤', ge: '≥', check: '✓', darr: '↓', uarr: '↑' };
export function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    if (e in NAMED) return NAMED[e];
    throw new Error(`Unknown HTML entity ${m}: add it to NAMED in tools/i18n.mjs`);
  });
}
const encText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;');
const encAttr = (s) => encText(s).replace(/"/g, '&quot;');

/* ---------------- a small, strict HTML tokenizer + tree ---------------- */
const TOKEN = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(script|style|textarea|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^\s=>"'\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*\s*\/?>|[^<]+|</gi;

function parse(html) {
  const root = { tag: '#root', children: [], start: 0, end: html.length, innerStart: 0, innerEnd: html.length };
  const stack = [root];
  let m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(html))) {
    const tok = m[0], at = m.index, top = stack[stack.length - 1];
    if (tok.startsWith('<!--') || /^<!doctype/i.test(tok)) continue;
    if (m[1]) { const open = tok.slice(0, tok.indexOf('>') + 1); top.children.push({ tag: m[1].toLowerCase(), opaque: true, start: at, openEnd: at + open.length, end: at + tok.length, attrs: attrsOf(open, at) }); continue; }
    if (tok === '<') throw new Error(`Stray "<" at offset ${at}`);
    if (tok[0] !== '<') { top.children.push({ text: tok, start: at, end: at + tok.length }); continue; }
    const close = tok[1] === '/';
    const name = tok.slice(close ? 2 : 1).match(/^[a-zA-Z][a-zA-Z0-9-]*/)[0].toLowerCase();
    if (close) {
      let i = stack.length - 1;
      while (i > 0 && stack[i].tag !== name) i--;
      if (i === 0) throw new Error(`Unexpected </${name}> at offset ${at}`);
      for (let j = stack.length - 1; j >= i; j--) { stack[j].innerEnd = j === i ? at : stack[j].innerEnd ?? at; stack[j].end = j === i ? at + tok.length : at; }
      stack.length = i;
      continue;
    }
    const el = { tag: name, start: at, openEnd: at + tok.length, innerStart: at + tok.length, children: [], attrs: attrsOf(tok, at), selfClosing: /\/>$/.test(tok) };
    top.children.push(el);
    if (VOID.has(name) || el.selfClosing) { el.end = el.innerEnd = el.openEnd; continue; }
    if (name === 'svg') {   // opaque: skip to its close tag
      const endAt = html.indexOf('</svg>', el.openEnd);
      el.opaque = true; el.end = endAt + 6; TOKEN.lastIndex = el.end; continue;
    }
    stack.push(el);
  }
  if (stack.length > 1) throw new Error(`Unclosed <${stack[stack.length - 1].tag}>`);
  return root;
}
const ATTR = /([^\s=>"'\/]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;
function attrsOf(tok, at) {
  const out = [];
  const head = tok.match(/^<\/?[a-zA-Z][a-zA-Z0-9-]*/)[0].length;
  const body = tok.slice(head).replace(/\/?>$/, '');
  let m;
  ATTR.lastIndex = 0;
  while ((m = ATTR.exec(body))) {
    if (m[2] === undefined) { out.push({ name: m[1].toLowerCase(), value: null }); continue; }
    const raw = m[3] ?? m[4] ?? m[5];
    const q = m[3] !== undefined ? 1 : m[4] !== undefined ? 1 : 0;
    const vStart = at + head + m.index + m[0].length - m[2].length + q;
    out.push({ name: m[1].toLowerCase(), value: raw, vStart, vEnd: vStart + raw.length });
  }
  return out;
}
const attr = (el, n) => el.attrs?.find((a) => a.name === n);

/* ---------------- units ---------------- */
const hasText = (n) => (n.text !== undefined ? /\S/.test(decode(n.text).replace(/ /g, ' ')) : !n.opaque && n.children?.some(hasText));
const inlineOnly = (n) => n.text !== undefined || (!n.opaque && INLINE.has(n.tag) && attr(n, 'translate')?.value !== 'no' && n.children.every(inlineOnly));

// Mask a run of nodes into "text with <k> markers" and the list of original tags for each marker.
function mask(html, nodes) {
  const tags = [];
  let out = '';
  const walk = (n) => {
    if (n.text !== undefined) { out += decode(n.text); return; }
    const k = tags.length + 1;
    const open = html.slice(n.start, n.openEnd);
    if (VOID.has(n.tag) || n.selfClosing) { tags.push({ open, close: null }); out += `<${k}/>`; return; }
    const closeTag = html.slice(n.innerEnd, n.end);
    tags.push({ open, close: closeTag });
    out += `<${k}>`;
    n.children.forEach(walk);
    out += `</${k}>`;
  };
  nodes.forEach(walk);
  return { text: out, tags };
}
const norm = (s) => s.replace(/[ \t\r\n]+/g, ' ').trim();

function unitsOf(html) {
  const units = [];
  const visit = (el) => {
    if (el.opaque || attr(el, 'translate')?.value === 'no') return;   // translate="no": language names, brand
    // runs of inline-only children between block children
    let run = [];
    const flush = () => {
      if (!run.some(hasText)) { run = []; return; }
      // trim whitespace-only text nodes at the edges (interior ones stay: they're the spaces between words)
      const trim = (ns) => {
        let a = 0, b = ns.length;
        while (a < b && ns[a].text !== undefined && !/\S/.test(ns[a].text)) a++;
        while (b > a && ns[b - 1].text !== undefined && !/\S/.test(ns[b - 1].text)) b--;
        return ns.slice(a, b);
      };
      // a run that is exactly one inline element and nothing else: use its inside (keeps a button/link's own tag out)
      let nodes = trim(run);
      while (nodes.length === 1 && nodes[0].text === undefined && nodes[0].children?.length) {
        const only = trim(nodes[0].children);
        if (!only.length) break;
        nodes = only;
      }
      const first = nodes[0], last = nodes[nodes.length - 1];
      // the replaced span starts at the first visible character and ends after the last (outer whitespace is kept)
      const start = first.start + (first.text !== undefined ? first.text.length - first.text.trimStart().length : 0);
      const end = last.end - (last.text !== undefined ? last.text.length - last.text.trimEnd().length : 0);
      const { text, tags } = mask(html, nodes);
      units.push({ kind: 'html', start, end, text: norm(text), tags });
      run = [];
    };
    for (const c of el.children) {
      if (c.text !== undefined || inlineOnly(c)) run.push(c);
      else { flush(); visit(c); }
    }
    flush();
  };
  const root = parse(html);
  // text attributes, anywhere (including inside units: handled separately because they're attribute values)
  const attrVisit = (n) => {
    if (n.text !== undefined) return;
    for (const a of n.attrs || []) {
      if (a.value === null || !/\S/.test(a.value)) continue;
      const isMeta = n.tag === 'meta' && a.name === 'content' && META_TEXT.test((attr(n, 'name') || attr(n, 'property'))?.value || '');
      if (TEXT_ATTRS.has(a.name) || isMeta) units.push({ kind: 'attr', start: a.vStart, end: a.vEnd, text: norm(decode(a.value)), tags: [] });
    }
    if (n.tag === 'title' && n.children?.[0]?.text) {
      const t = n.children[0];
      units.push({ kind: 'html', start: t.start, end: t.end, text: norm(decode(t.text)), tags: [] });
    }
    n.children?.forEach(attrVisit);
  };
  const body = findTag(root, 'body');
  if (!body) throw new Error('no <body>');
  visit(body);
  attrVisit(root);
  // text with no letters (prices, arrows, numbers only) needs no translation
  return units.filter((u) => /\p{L}/u.test(u.text.replace(/<\/?\d+\/?>/g, '')));
}
function findTag(n, tag) {
  if (n.tag === tag) return n;
  for (const c of n.children || []) { const f = c.text === undefined && findTag(c, tag); if (f) return f; }
  return null;
}
export const idOf = (text) => createHash('sha1').update(text).digest('hex').slice(0, 12);

/* ---------------- validation ---------------- */
const markers = (s) => (s.match(/<\/?\d+\/?>/g) || []).slice().sort();
const numbersIn = (s) => (s.replace(/<\/?\d+\/?>/g, ' ').replace(/\{\w+\}/g, ' ').match(/\d+(?:[.,]\d+)*/g) || []).map((n) => n.replace(/,/g, '')).sort();
export function problems(src, t, lang, same = false) {   // same: the translator marked it intentionally identical (e.g. "Total")
  const out = [];
  if (typeof t !== 'string' || !t.trim()) return ['missing'];
  const a = markers(src).join(), b = markers(t).join();
  if (a !== b) out.push(`markers differ: ${a || '(none)'} vs ${b || '(none)'}`);
  const ph = (x) => (x.match(/\{\w+\}/g) || []).sort().join();
  if (ph(src) !== ph(t)) out.push(`placeholders differ: ${ph(src) || '(none)'} vs ${ph(t) || '(none)'}`);
  // markers must nest properly
  const st = [];
  for (const m of t.match(/<\/?\d+\/?>/g) || []) {
    if (m.endsWith('/>')) continue;
    if (m[1] === '/') { if (st.pop() !== m.slice(2, -1)) { out.push('markers badly nested'); break; } } else st.push(m.slice(1, -1));
  }
  // every number (prices, percentages, counts) must survive, digit for digit
  // a date may name its month as a number in translation (Nov 24, 2026 → 2026年11月24日): that number is allowed extra
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const tNums = numbersIn(t);
  for (const w of src.toLowerCase().match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/g) || []) {
    const i = tNums.indexOf(String(MONTHS.indexOf(w.slice(0, 3)) + 1));
    if (i >= 0 && tNums.filter((x) => x === tNums[i]).length > numbersIn(src).filter((x) => x === tNums[i]).length) tNums.splice(i, 1);
  }
  const na = numbersIn(src).join(' '), nb = tNums.join(' ');
  if (na !== nb) out.push(`numbers differ: [${na}] vs [${nb}]`);
  if (/[<>]/.test(t.replace(/<\/?\d+\/?>/g, ''))) out.push('stray < or >');
  // unchanged text is fine only when it is all names, codes or numbers
  const KEEP = /MiseView|Square|Toast|Stripe|Supabase|Anthropic|Google|Apple|Netlify|Postmark|QuickBooks|Xero|Unsplash|Harbor Foodservice|Green Valley Produce|Northside Dairy|Coastal Bakery|Valley Provisions|Harbor Street Kitchen|Harborview Bistro|Metro Wholesale|\b[A-Z0-9][A-Z0-9\/.&-]*\b|\S+@\S+|https?:\/\/\S+|\$/g;
  if (lang && !same && t === src && /\p{L}{4,}/u.test(src.replace(/<\/?\d+\/?>/g, ' ').replace(KEEP, ''))) out.push('identical to English');
  return out;
}

/* ---------------- script strings ---------------- */
// Text the site's scripts put on the page: every literal passed to T(...), plus messages that come from the scanner
// server and unit names the scanner may return. Translations go to public/<lang>/strings.js.
const SCRIPTS = ['site.js', 'home.js', 'demo.js', 'scanner.js', 'scenes.js'];
const LIT = String.raw`('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")`;
const T_CALL = new RegExp(String.raw`\bT\(\s*(?:[^()'"\`]*?\?\s*)?` + LIT + String.raw`(?:\s*:\s*` + LIT + ')?', 'g');
export const EXTRA_STRINGS = [
  // scanner server messages (netlify/server/index.mjs)
  'You have scanned a lot of invoices in a short time. Please wait a while and try again.',
  'You have reached today’s limit for the free scanner. Start a free MiseView trial at https://miseview.com/signup to scan more.',
  'The free scanner has reached its daily limit. Please try again tomorrow.',
  'The free scanner is temporarily unavailable. Please try again later.',
  'This scanner can only be used from miseview.com.',
  'The upload could not be read.',
  'That file is too large. Please use a file under 7 MB.',
  'Please upload a photo (JPEG, PNG, WebP) or a PDF.',
  'That file doesn’t look like a valid photo or PDF. Please try another file.',
  'Please complete the verification and try again.',
  // units the scanner may return (shown after a price, e.g. "$2.35 / lb")
  'lb', 'oz', 'fl oz', 'gal', 'qt', 'pt', 'ea', 'each', 'kg', 'g', 'l', 'L', 'ml', 'unit', 'case', 'dozen',
];
const unq = (lit) => (0, eval)(lit);   // a JS string literal from our own source files
export function scriptStrings() {
  const out = new Set(EXTRA_STRINGS);
  for (const f of SCRIPTS) {
    const src = readFileSync(join(PUB, f), 'utf8');
    let m; T_CALL.lastIndex = 0;
    while ((m = T_CALL.exec(src))) { out.add(unq(m[1])); if (m[2]) out.add(unq(m[2])); }
  }
  return [...out];
}

/* ---------------- commands ---------------- */
function readPage(p) { return readFileSync(join(PUB, p + '.html'), 'utf8'); }
function extract() {
  const map = new Map();
  for (const p of PAGES) {
    for (const u of unitsOf(readPage(p))) {
      const id = idOf(u.text);
      const e = map.get(id) || { id, text: u.text, pages: [] };
      if (!e.pages.includes(p)) e.pages.push(p);
      map.set(id, e);
    }
  }
  for (const text of scriptStrings()) {
    const id = idOf(text);
    const e = map.get(id) || { id, text, pages: [] };
    e.script = true;
    map.set(id, e);
  }
  const list = [...map.values()];
  mkdirSync(I18N, { recursive: true });
  writeFileSync(join(I18N, 'source.json'), JSON.stringify(list, null, 1) + '\n');
  const words = list.reduce((n, u) => n + u.text.replace(/<\/?\d+\/?>/g, ' ').split(/\s+/).filter(Boolean).length, 0);
  console.log(`${list.length} units, ${words} words → i18n/source.json`);
}
function load(lang) {
  const f = join(I18N, `${lang}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
}
function check(langs = Object.keys(LANGS)) {
  const src = JSON.parse(readFileSync(join(I18N, 'source.json'), 'utf8'));
  let bad = 0;
  for (const lang of langs) {
    const tr = load(lang);
    for (const u of src) {
      const p = problems(u.text, tr[u.id]?.t, lang, tr[u.id]?.same === true);
      if (p.length) { bad++; if (bad <= 40) console.log(`${lang} ${u.id} ${p.join('; ')}\n   EN: ${u.text.slice(0, 140)}\n   ${lang.toUpperCase()}: ${String(tr[u.id]?.t ?? '').slice(0, 140)}`); }
      else if (tr[u.id].en !== u.text) { bad++; console.log(`${lang} ${u.id} English changed since translation`); }
    }
    const extra = Object.keys(tr).filter((k) => !src.some((u) => u.id === k));
    if (extra.length) console.log(`${lang}: ${extra.length} unused entries (fine; source text changed)`);
  }
  console.log(bad ? `${bad} problem(s)` : 'all translations present and valid');
  return bad;
}

const localHref = (v, lang) => {
  if (!v || !v.startsWith('/') || v.startsWith('//')) return v;
  const [path, rest = ''] = v.split(/(?=[?#])/);
  if (path === '/' || path === '/index' || path === '/index.html') return `/${lang}/${rest}`;
  const clean = path.replace(/\.html$/, '');
  if (clean === '/signup' || clean === '/login') return `/${lang}${clean}${rest}`;   // netlify.toml decides where these go
  return PAGE_PATHS.has(clean) ? `/${lang}${clean}${rest}` : v;
};
/** One translated page: English HTML in, the same page in `lang` out (only text, attributes and links change). */
export function renderPage(html, p, lang, tr, { raw = false } = {}) {   // raw: no link or head changes (for tests)
  // An opening tag with its text attributes translated and its internal link pointed at this language.
  const fixTag = (open) => {
    const name = open.match(/^<([a-zA-Z][a-zA-Z0-9-]*)/)[1].toLowerCase();
    const attrs = attrsOf(open, 0);
    const isLangLink = attrs.some((a) => a.name === 'data-lang-link');
    const metaKind = (attrs.find((a) => a.name === 'name' || a.name === 'property') || {}).value || '';
    let s = open;
    for (const a of [...attrs].reverse()) {
      if (a.value === null) continue;
      let v = null;
      if ((TEXT_ATTRS.has(a.name) || (name === 'meta' && a.name === 'content' && META_TEXT.test(metaKind))) && /\S/.test(a.value)) {
        const key = norm(decode(a.value));
        if (/\p{L}/u.test(key)) v = encAttr(tr[idOf(key)].t);
      } else if (!raw && (a.name === "href" || a.name === "action") && name !== "link" && !isLangLink) {
        const nv = localHref(a.value, lang);
        if (nv !== a.value) v = nv;
      }
      if (v !== null) s = s.slice(0, a.vStart) + v + s.slice(a.vEnd);
    }
    return s;
  };
  const edits = [];
  const units = unitsOf(html);
  const spans = units.filter((u) => u.kind === 'html').map((u) => [u.start, u.end]);
  const inSpan = (pos) => spans.some(([a, b]) => pos >= a && pos < b);
  for (const u of units) {
    if (u.kind === 'attr') continue;   // attributes are handled tag by tag below
    const t = tr[idOf(u.text)].t;
    const out = encText(t).replace(/&lt;(\/?)(\d+)(\/?)&gt;/g, (m, c, k) => {
      const tag = u.tags[Number(k) - 1];
      return c ? tag.close : fixTag(tag.open);
    });
    edits.push({ start: u.start, end: u.end, out });
  }
  // every opening tag outside the translated text: translate its text attributes, localise its links
  const root = parse(html);
  const tagVisit = (n) => {
    if (n.text !== undefined) return;
    if (n.tag !== '#root' && n.openEnd !== undefined && !inSpan(n.start)) {
      const open = html.slice(n.start, n.openEnd), fixed = fixTag(open);
      if (fixed !== open) edits.push({ start: n.start, end: n.openEnd, out: fixed });
    }
    n.children?.forEach(tagVisit);
  };
  tagVisit(root);
  edits.sort((a, b) => b.start - a.start);
  for (let i = 1; i < edits.length; i++) if (edits[i].end > edits[i - 1].start) throw new Error(`${p}: overlapping edits at ${edits[i].start}`);
  let out = html;
  for (const e of edits) out = out.slice(0, e.start) + e.out + out.slice(e.end);
  if (raw) return out;
  // language, canonical URL, current language in the menu, and the page's script strings
  const pagePath = p === 'index' ? '/' : '/' + p;
  out = out.replace(/<html lang="en"/, `<html lang="${HTML_LANG[lang]}"${RTL.has(lang) ? ' dir="rtl"' : ''}`)
    .replace(/(<link rel="canonical" href="https:\/\/miseview\.com)([^"]*)"/, (m, a) => `${a}/${lang}${pagePath === '/' ? '/' : pagePath}"`)
    .replace(/(<meta property="og:url" content="https:\/\/miseview\.com)([^"]*)"/, (m, a) => `${a}/${lang}${pagePath === '/' ? '/' : pagePath}"`)
    .replace(/ data-lang-link="en" aria-current="true"/g, ' data-lang-link="en"')
    .replace(new RegExp(` data-lang-link="${lang}"`, 'g'), ` data-lang-link="${lang}" aria-current="true"`)
    .replace(/(data-lang-current[^>]*>)EN</g, `$1${CODE[lang]}<`)
    // Terms and Privacy stay in English: say so next to every link to them
    .replace(/(<a [^>]*href="\/(?:terms|privacy)"[^>]*>)([\s\S]*?)(<\/a>)/g, (m, a, t, c) => `${a}${t} <small class="in-english">${IN_ENGLISH[lang]}</small>${c}`)
    .replace(/<script src="\/site\.js" defer><\/script>/, `<script src="/${lang}/strings.js" defer></script>\n<script src="/site.js" defer></script>`);
  if (!out.includes(`/${lang}/strings.js`)) throw new Error(`${p}: no site.js script tag to put the strings before`);
  return out;
}

// Sitemap with every language version of each page linked to the others (hreflang), so search engines show the
// Spanish page to Spanish searchers, and so on. Terms and Privacy are English only.
const SITEMAP_PAGES = ['index', 'product', 'tour', 'restaurants', 'pricing', 'about', 'demo', 'faq', 'contact', 'enquiry', 'security'];
function sitemap(today) {
  const url = (l, p) => `https://miseview.com${l === 'en' ? '' : '/' + l}${p === 'index' ? '/' : '/' + p}`;
  const langs = ['en', ...Object.keys(LANGS)];
  const alts = (p) => langs.map((l) => `<xhtml:link rel="alternate" hreflang="${HTML_LANG[l]}" href="${url(l, p)}"/>`).join('') + `<xhtml:link rel="alternate" hreflang="x-default" href="${url('en', p)}"/>`;
  const rows = [];
  for (const p of SITEMAP_PAGES) for (const l of langs) rows.push(`  <url><loc>${url(l, p)}</loc><lastmod>${today}</lastmod>${alts(p)}</url>`);
  for (const p of ['privacy', 'terms']) rows.push(`  <url><loc>https://miseview.com/${p}</loc><lastmod>${today}</lastmod></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${rows.join('\n')}\n</urlset>\n`;
}

function build(only) {   // only: preview some languages (no sitemap); a full build checks and writes every language
  const langs = only?.length ? only : Object.keys(LANGS);
  if (check(langs)) throw new Error('Fix the translations above before building.');
  for (const lang of langs) {
    const tr = load(lang);
    const dir = join(PUB, lang);
    mkdirSync(dir, { recursive: true });
    for (const p of PAGES) writeFileSync(join(dir, p + '.html'), renderPage(readPage(p), p, lang, tr));
    const dict = Object.fromEntries(scriptStrings().map((t) => [t, tr[idOf(t)].t]));
    writeFileSync(join(dir, 'strings.js'), `/* Generated by tools/i18n.mjs from i18n/${lang}.json: do not edit. */\nwindow.MV_STRINGS = ${JSON.stringify(dict, null, 1)};\n`);
    console.log(`${lang}: ${PAGES.length} pages`);
  }
  if (only?.length) return;
  writeFileSync(join(PUB, 'sitemap.xml'), sitemap(new Date().toISOString().slice(0, 10)));
  console.log('sitemap.xml updated');
}

const cmd = process.argv[2];
if (cmd === 'extract') extract();
else if (cmd === 'check') process.exitCode = check(process.argv[3] ? [process.argv[3]] : undefined) ? 1 : 0;
else if (cmd === 'build') build(process.argv.slice(3));
else if (cmd) { console.error('usage: node tools/i18n.mjs extract|check [lang]|build [lang...]'); process.exitCode = 2; }
export { unitsOf, parse };

/* MiseView — shared site behaviour.
   Navigation, reveal-on-scroll, counters, Netlify Forms submission,
   UTM attribution and privacy-safe analytics events. */
(() => {
  'use strict';

  /* Translations: translated pages (/es, /fr, /zh) load /<lang>/strings.js before this file. mvT returns the
     English text unchanged on English pages, or when a string has no translation. {name} fills in values. */
  const STRINGS = window.MV_STRINGS || {};
  const T = (s, vars) => {
    let out = Object.prototype.hasOwnProperty.call(STRINGS, s) ? STRINGS[s] : s;
    if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
    return out;
  };
  window.mvT = T;

  /* Footer copyright year: the HTML carries a static fallback year. */
  document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = String(new Date().getFullYear()); });

  /* ---------------- Analytics ----------------
     Set GA_MEASUREMENT_ID to a GA4 ID (G-XXXXXXX) to enable Google Analytics.
     Events are also pushed to window.dataLayer so Google Tag Manager or an
     ad platform can listen without code changes.
     Only whitelisted, non-sensitive parameters are ever sent: never invoice
     contents, recipes, calculator values or form field values. */
  const GA_MEASUREMENT_ID = '';
  const SAFE_KEYS = ['label', 'location', 'form', 'calculator', 'step', 'method', 'page', 'result'];
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  if (/^G-[A-Z0-9]+$/.test(GA_MEASUREMENT_ID)) {
    const s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_MEASUREMENT_ID;
    document.head.appendChild(s);
    window.gtag = gtag;
    gtag('js', new Date());
    gtag('config', GA_MEASUREMENT_ID);
  }
  const track = (event, params = {}) => {
    const clean = {};
    for (const k of SAFE_KEYS) {
      const v = params[k];
      if (typeof v === 'string') clean[k] = v.slice(0, 80);
      else if (typeof v === 'number' && Number.isFinite(v) && k === 'step') clean[k] = v;
    }
    window.dataLayer.push({ event, ...clean });
    if (window.gtag) window.gtag('event', event, clean);
  };
  window.mvTrack = track;

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-track]');
    if (!el) return;
    track(el.dataset.track, { label: el.dataset.trackLabel || el.textContent.trim(), location: el.dataset.trackLocation || location.pathname });
  });

  /* ---------------- UTM attribution ----------------
     First-touch campaign parameters are kept for 30 days in this browser and
     added to form submissions so leads can be tied to campaigns. */
  const ATTR_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid'];
  const ATTR_STORE = 'mv_attr';
  let attr = {};
  try {
    const saved = JSON.parse(localStorage.getItem(ATTR_STORE) || 'null');
    if (saved && Date.now() - saved.t < 30 * 864e5) attr = saved.v;
    const q = new URLSearchParams(location.search);
    const fresh = {};
    ATTR_KEYS.forEach((k) => { const v = q.get(k); if (v) fresh[k] = v.slice(0, 120); });
    if (Object.keys(fresh).length && !attr.utm_source && !attr.gclid) {
      attr = { ...fresh, landing_page: location.pathname };
      localStorage.setItem(ATTR_STORE, JSON.stringify({ t: Date.now(), v: attr }));
    }
    if (!attr.landing_page) {
      const lp = sessionStorage.getItem('mv_lp') || location.pathname;
      sessionStorage.setItem('mv_lp', lp);
      attr.landing_page = attr.landing_page || lp;
    }
  } catch { /* storage unavailable: attribution simply isn't recorded */ }

  /* ---------------- Header ---------------- */
  const header = document.querySelector('.site-header');
  const onScroll = () => header && header.classList.toggle('is-scrolled', window.scrollY > 8);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  const toggle = document.querySelector('.nav-toggle');
  const panel = document.getElementById('mobile-nav');
  if (toggle && panel) {
    const setOpen = (open) => {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? T('Close menu') : T('Open menu'));
      panel.classList.toggle('is-open', open);
      header.classList.toggle('is-open', open);
      document.documentElement.classList.toggle('nav-locked', open);
      panel.inert = !open;
      if (open) panel.querySelector('a')?.focus({ preventScroll: true });
    };
    panel.inert = true;
    toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
    panel.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') { setOpen(false); toggle.focus(); }
    });
    window.matchMedia('(min-width: 961px)').addEventListener('change', (m) => { if (m.matches) setOpen(false); });
  }

  /* Language menu: a <details> (works without JavaScript); close it on Escape or a click elsewhere. */
  document.querySelectorAll('.lang-menu').forEach((menu) => {
    document.addEventListener('click', (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false; });
    menu.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); } });
  });

  /* ---------------- Motion helpers ---------------- */
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fmt = {
    money: (n) => (n < 0 ? '−' : '') + '$' + Math.round(Math.abs(n)).toLocaleString('en-US'),
    money2: (n) => '$' + n.toFixed(2),
    int: (n) => Math.round(n).toLocaleString('en-US'),
    dec1: (n) => n.toFixed(1),
    dec2: (n) => n.toFixed(2),
    pct: (n) => Math.round(n) + '%',
    pct1: (n) => n.toFixed(1) + '%',
  };
  window.mvFmt = fmt;

  const countTo = (el, to, { format = 'int', duration = 1400, from = 0, prefix = '', suffix = '' } = {}) => {
    const f = fmt[format] || fmt.int;
    if (reduce) { el.textContent = prefix + f(to) + suffix; return; }
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const e = 1 - Math.pow(1 - t, 4);
      el.textContent = prefix + f(from + (to - from) * e) + suffix;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  window.mvCountTo = countTo;

  document.querySelectorAll('.draw').forEach((p) => {
    try { p.style.setProperty('--len', Math.ceil(p.getTotalLength()) + 1); } catch { /* not a geometry element */ }
  });

  const counters = [...document.querySelectorAll('[data-count]')];
  if (!reduce && 'IntersectionObserver' in window) {
    counters.forEach((el) => { el.textContent = (el.dataset.prefix || '') + (fmt[el.dataset.format] || fmt.int)(0) + (el.dataset.suffix || ''); });
  }

  const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      const el = en.target;
      el.classList.add('is-in');
      if (el.dataset.count != null && !reduce) {
        countTo(el, parseFloat(el.dataset.count), { format: el.dataset.format, prefix: el.dataset.prefix || '', suffix: el.dataset.suffix || '', duration: +(el.dataset.duration || 1600) });
      }
      io.unobserve(el);
    });
  }, { rootMargin: '0px 0px -12% 0px', threshold: 0.12 }) : null;

  document.querySelectorAll('.reveal, [data-inview], [data-count]').forEach((el) => {
    if (io) io.observe(el); else el.classList.add('is-in');
  });

  /* ---------------- Forms ----------------
     Netlify Forms, submitted in place. Without JavaScript the forms still post
     normally and land on /thanks. */
  const MESSAGES = {
    'valueMissing': T('This field is required.'),
    'typeMismatch:email': T('Enter a valid email address, like name@restaurant.com.'),
    'typeMismatch': T('Check the format of this field.'),
    'patternMismatch': T('Check the format of this field.'),
    'tooShort': T('This looks too short.'),
    'tooLong': T('This is too long.'),
  };
  const errorFor = (input) => {
    const v = input.validity;
    if (v.valueMissing) return input.dataset.required || MESSAGES.valueMissing;
    if (v.typeMismatch) return MESSAGES['typeMismatch:' + input.type] || MESSAGES.typeMismatch;
    if (v.patternMismatch) return input.dataset.pattern || MESSAGES.patternMismatch;
    if (v.tooShort) return MESSAGES.tooShort;
    if (v.tooLong) return MESSAGES.tooLong;
    return '';
  };
  const showError = (input) => {
    const msg = errorFor(input);
    const box = input.closest('.f')?.querySelector('.err-msg');
    input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (box) box.textContent = msg;
    return !msg;
  };

  document.querySelectorAll('form[data-ajax]').forEach((form) => {
    const status = form.querySelector('.form-status');
    const button = form.querySelector('button[type=submit]');
    const label = button ? button.textContent : '';
    const name = form.getAttribute('name');

    // Fill attribution fields.
    Object.entries(attr).forEach(([k, v]) => { const f = form.elements.namedItem(k); if (f && !f.value) f.value = v; });
    const pageField = form.elements.namedItem('page');
    if (pageField) pageField.value = location.pathname;

    // Prefill from query string (e.g. /signup?intent=demo).
    const q = new URLSearchParams(location.search);
    ['intent', 'topic'].forEach((k) => {
      const v = q.get(k);
      if (!v) return;
      const group = form.querySelectorAll(`[name="${k}"]`);
      group.forEach((el) => {
        if ((el.type === 'radio' || el.type === 'checkbox') && el.value.toLowerCase() === v.toLowerCase()) el.checked = true;
        else if (el.tagName === 'SELECT') { [...el.options].forEach((o) => { if (o.value.toLowerCase() === v.toLowerCase()) el.value = o.value; }); }
      });
    });

    form.querySelectorAll('input, select, textarea').forEach((input) => {
      if (input.type === 'hidden' || input.closest('.hp')) return;
      input.addEventListener('blur', () => { if (input.value) showError(input); });
      input.addEventListener('input', () => { if (input.getAttribute('aria-invalid') === 'true') showError(input); });
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const fields = [...form.querySelectorAll('input, select, textarea')].filter((i) => i.type !== 'hidden' && !i.closest('.hp') && i.willValidate);
      const ok = fields.map(showError).every(Boolean);
      if (!ok) {
        fields.find((f) => f.getAttribute('aria-invalid') === 'true')?.focus();
        if (status) { status.className = 'form-status err'; status.textContent = T('Please check the highlighted fields.'); }
        return;
      }
      if (button) { button.disabled = true; button.textContent = T('Sending…'); }
      if (status) { status.className = 'form-status'; status.textContent = ''; }
      try {
        const res = await fetch('/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(new FormData(form)).toString(),
        });
        if (!res.ok) throw new Error(String(res.status));
        const intent = form.querySelector('[name="intent"]:checked')?.value || form.querySelector('select[name="topic"]')?.value;
        track(form.dataset.event || 'form_submit', { form: name, label: intent });
        if (intent === 'demo') track('demo_request', { form: name });
        if (form.querySelector('.form-success')) {
          form.classList.add('is-sent');
          const s = form.querySelector('.form-success');
          s.setAttribute('tabindex', '-1');
          s.focus();
        } else if (status) {
          status.className = 'form-status ok';
          status.textContent = form.dataset.success || T('Thanks. We received your submission.');
        }
        form.reset();
      } catch {
        if (status) { status.className = 'form-status err'; status.textContent = T('That didn’t send. Check your connection and try again. If it keeps failing, email us from the contact page.'); }
      } finally {
        if (button) { button.disabled = false; button.textContent = label; }
      }
    });
  });

  /* ---------------- Calculator inputs ----------------
     Pairs a number input with a range slider. The number input accepts any
     value within [min, max]; the slider covers the common range. Invalid
     entries are flagged and never fed into calculations. */
  window.mvBind = ({ num, range, min, max, int = false, onChange }) => {
    const err = document.getElementById((range || num).id.replace(/-n$/, '') + '-err');
    const box = num.closest('.num-input');
    let last = parseFloat(num.value);
    const paint = (v) => {
      if (!range) return;
      const lo = +range.min, hi = +range.max;
      range.style.setProperty('--fill', (Math.min(1, Math.max(0, (v - lo) / (hi - lo))) * 100).toFixed(2) + '%');
    };
    const setError = (msg) => {
      box?.classList.toggle('invalid', !!msg);
      num.setAttribute('aria-invalid', msg ? 'true' : 'false');
      if (err) { err.textContent = msg; err.hidden = !msg; if (msg) num.setAttribute('aria-describedby', err.id); }
    };
    const accept = (v, from) => {
      last = v;
      if (from !== 'num') num.value = String(v);
      if (from !== 'range' && range) range.value = String(Math.min(+range.max, Math.max(+range.min, v)));
      paint(v);
      setError('');
      onChange(v);
    };
    num.addEventListener('input', () => {
      const raw = num.value.trim();
      const v = raw === '' ? NaN : Number(raw);
      if (!Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) {
        setError(T(int ? 'Enter a whole number from {min} to {max}.' : 'Enter a number from {min} to {max}.', { min: min.toLocaleString('en-US'), max: max.toLocaleString('en-US') }));
        return;
      }
      accept(v, 'num');
    });
    num.addEventListener('blur', () => { if (num.getAttribute('aria-invalid') === 'true') { num.value = String(last); setError(''); } });
    range?.addEventListener('input', () => accept(int ? Math.round(+range.value) : +range.value, 'range'));
    paint(last);
    return { set: (v) => accept(v), get: () => last, error: setError };
  };

  /* Pricing engagement */
  const pricing = document.getElementById('pricing');
  if (pricing && io) {
    const pio = new IntersectionObserver((en) => { if (en[0].isIntersecting) { track('pricing_view', { location: location.pathname }); pio.disconnect(); } }, { threshold: 0.3 });
    pio.observe(pricing);
  }
})();

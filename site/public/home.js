/* MiseView homepage interactions:
   signature scroll story, feature explorer, ROI and break-even calculators. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const track = window.mvTrack || (() => {});
  const T = window.mvT || ((s, v) => (v ? s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : s));
  const monthlyPrice = Number($('[data-monthly-price]')?.value);
  const annualPrice = monthlyPrice * 12;
  const minutesToBreakEven = (hourlyCost) => Math.round((annualPrice / 52 / hourlyCost) * 60);
  const money = (n) => (n < -0.5 ? '−' : '') + '$' + Math.round(Math.abs(n)).toLocaleString('en-US');
  const fmtMinutes = (m) => {
    if (m < 1) return T('Under 1 min');
    if (m < 60) return T('{m} min', { m });
    const h = Math.floor(m / 60), r = m % 60;
    return T(h > 1 ? '{h} hrs' : '{h} hr', { h }) + (r ? ' ' + T('{m} min', { m: r }) : '');
  };
  const once = (() => { const seen = new Set(); return (k, fn) => { if (!seen.has(k)) { seen.add(k); fn(); } }; })();

  /* ---------------- Signature story ----------------
     Normal page scrolling drives the stage: no scroll hijacking. The active
     step is whichever caption has crossed the reading line. */
  const story = $('[data-story]');
  if (story) {
    const stage = $('.stage', story);
    const steps = $$('.story-step', story);
    const bars = $$('.story-progress i', story);
    const labels = $$('.story-labels span', story);
    const mobileQ = matchMedia('(max-width: 960px)');
    let current = -1, ticking = false;

    const setStage = (n) => {
      if (n === current) return;
      current = n;
      stage.dataset.stage = String(n);
      steps.forEach((s, i) => s.classList.toggle('is-active', i === Math.max(0, n - 1)));
      labels.forEach((l, i) => l.classList.toggle('on', i === n - 1));
      if (n > 0) once('story' + n, () => track('story_progress', { step: n }));
    };
    const fit = () => {
      const w = stage.clientWidth, h = stage.clientHeight;
      const k = mobileQ.matches ? Math.min(1, (w - 16) / 350, (h - 40) / 430) : Math.min(1.12, (w - 24) / 700, (h - 70) / 520);
      stage.style.setProperty('--k', Math.max(0.55, k).toFixed(3));
    };
    const update = () => {
      ticking = false;
      const vh = innerHeight;
      const line = mobileQ.matches ? vh * 0.8 : vh * 0.58;
      const stageTop = stage.getBoundingClientRect().top;
      let n = stageTop > vh * 0.7 ? 0 : 1;
      steps.forEach((s, i) => { if (i > 0 && s.getBoundingClientRect().top < line) n = i + 1; });
      setStage(n);
      steps.forEach((s, i) => {
        const r = s.getBoundingClientRect();
        bars[i]?.style.setProperty('--f', Math.min(1, Math.max(0, (line - r.top) / r.height)).toFixed(3));
      });
    };
    const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
    fit();
    update();
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', () => { fit(); onScroll(); });
    if ('ResizeObserver' in window) new ResizeObserver(fit).observe(stage);
  }

  /* ---------------- Feature explorer (tabs) ---------------- */
  $$('[data-explorer]').forEach((ex) => {
    const tabs = $$('[role=tab]', ex);
    const select = (tab, focus) => {
      tabs.forEach((t) => {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        const panel = document.getElementById(t.getAttribute('aria-controls'));
        panel.hidden = !on;
        if (on) panel.querySelectorAll('[data-inview]').forEach((v) => v.classList.add('is-in'));
      });
      if (focus) tab.focus();
      if (matchMedia('(max-width: 960px)').matches) tab.scrollIntoView({ block: 'nearest', inline: 'center', behavior: reduce ? 'auto' : 'smooth' });
      track('feature_tab', { label: tab.querySelector('.t-t').textContent });
    };
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => select(t));
      t.addEventListener('keydown', (e) => {
        const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
        let j = null;
        if (e.key in keys) j = (i + keys[e.key] + tabs.length) % tabs.length;
        if (e.key === 'Home') j = 0;
        if (e.key === 'End') j = tabs.length - 1;
        if (j != null) { e.preventDefault(); select(tabs[j], true); }
      });
    });
  });

  /* ---------------- Animated number output ---------------- */
  const tweens = new WeakMap();
  const show = (el, value, format) => {
    if (!el) return;
    const prev = tweens.get(el);
    const from = prev ? prev.v : value;
    if (prev?.raf) cancelAnimationFrame(prev.raf);
    const rec = { v: value, raf: 0 };
    tweens.set(el, rec);
    if (reduce || from === value || !Number.isFinite(from)) { el.textContent = format(value); return; }
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / 420);
      const e = 1 - Math.pow(1 - t, 3);
      el.textContent = format(from + (value - from) * e);
      if (t < 1) rec.raf = requestAnimationFrame(step);
    };
    rec.raf = requestAnimationFrame(step);
  };

  /* ---------------- ROI calculator ---------------- */
  const roiEl = $('[data-roi]');
  if (roiEl) {
    const DEF = { rev: 80000, loc: 1, hrs: 10, auto: 80, rate: 25, pay: 50, fc: 30, red: 1.5 };
    const LIM = { rev: [0, 1e8], loc: [1, 500, true], hrs: [0, 168], auto: [0, 100], rate: [0, 500], pay: [0, 100], fc: [0, 100], red: [0, 100] };
    const st = { ...DEF, basis: 'per' };
    const out = (k) => $$(`[data-out="${k}"]`, roiEl);
    const put = (k, text) => out(k).forEach((el) => { el.textContent = text; });
    const binds = {};

    const calc = () => {
      const locs = Math.max(1, Math.round(st.loc));
      const red = Math.min(st.red, st.fc);
      const weekly = st.hrs * (st.auto / 100) * locs;
      const annualHrs = weekly * 52;
      const labor = annualHrs * st.rate;
      const payroll = labor * (st.pay / 100);
      const realloc = labor - payroll;
      const annualRev = st.rev * 12 * (st.basis === 'per' ? locs : 1);
      const food = annualRev * (red / 100);
      const gross = labor + food;
      const subYr = annualPrice * locs; // one subscription per location
      const netCash = payroll + food - subYr;
      const netEcon = netCash + realloc;
      const roi = (netCash / subYr) * 100;
      const beMin = st.rate > 0 ? minutesToBreakEven(st.rate) : null;
      const cashGross = payroll + food;
      const payback = cashGross > 0 ? subYr / (cashGross / 365) : null;
      return { locs, red, weekly, annualHrs, labor, payroll, realloc, annualRev, food, gross, subYr, netCash, netEcon, roi, beMin, payback };
    };

    const render = () => {
      const r = calc();
      // Cross-field validation: the reduction can't exceed current food cost.
      binds.red?.error(st.red > st.fc ? T('Can’t be more than your current food cost ({fc}%). Using {fc} points.', { fc: st.fc }) : '');

      show(out('netEcon')[0], r.netEcon, money);
      show(out('netEconM')[0], r.netEcon, money);
      show(out('netCash')[0], r.netCash, money);
      [out('netEcon')[0], out('netEconM')[0]].forEach((el) => el && el.classList.toggle('is-neg', r.netEcon < 0));
      put('netEcon2', money(r.netEcon));
      put('roi', Math.round(r.roi).toLocaleString('en-US') + '%');
      put('food', money(r.food)); put('food2', money(r.food));
      put('payroll', money(r.payroll)); put('payroll2', money(r.payroll));
      put('realloc', money(r.realloc)); put('realloc2', money(r.realloc));
      put('subNeg', '−' + money(r.subYr));
      put('subYr', money(r.subYr));
      put('labor', money(r.labor));
      put('gross', money(r.gross));
      put('wk', r.weekly.toFixed(1));
      put('mo', (r.annualHrs / 12).toFixed(1));
      put('yr', Math.round(r.annualHrs).toLocaleString('en-US'));
      put('newFc', (st.fc - r.red).toFixed(1) + '%');
      put('be', r.beMin == null ? '—' : fmtMinutes(r.beMin));
      const payDays = r.payback == null ? null : Math.round(r.payback);   // '1 day', never '1 days'
      put('payback', r.payback == null ? T('Not from cash savings') : r.payback < 1 ? T('Under 1 day') : r.payback > 365 ? T('More than a year') : T(payDays === 1 ? '1 day' : '{n} days', { n: payDays }));
      put('basisNote', st.basis === 'per'
        ? T(r.locs > 1 ? 'Per-location revenue × {n} locations = {total} a year.' : 'Per-location revenue × 1 location = {total} a year.', { n: r.locs, total: money(r.annualRev) })
        : T(r.locs > 1 ? 'Combined revenue for all {n} locations = {total} a year, not multiplied again.' : 'Combined revenue for your location = {total} a year, not multiplied again.', { n: r.locs, total: money(r.annualRev) }));

      // Waterfall
      const segs = { food: [0, r.food], payroll: [r.food, r.food + r.payroll], realloc: [r.food + r.payroll, r.gross], sub: [r.gross - r.subYr, r.gross], net: [Math.min(0, r.netEcon), Math.max(0, r.netEcon)] };
      const lo = Math.min(0, r.netEcon, r.gross - r.subYr);
      const hi = Math.max(r.gross, 1);
      const span = hi - lo || 1;
      Object.entries(segs).forEach(([k, [a, b]]) => {
        const el = $(`[data-wf="${k}"]`, roiEl);
        if (!el) return;
        el.style.setProperty('--a', (((Math.min(a, b) - lo) / span) * 100).toFixed(2));
        el.style.setProperty('--w', ((Math.abs(b - a) / span) * 100).toFixed(2));
      });
      $('.waterfall', roiEl)?.setAttribute('aria-label', T('Annual breakdown: food cost savings {food}, payroll savings {payroll}, reallocated time {realloc}, subscription minus {sub}, net economic benefit {net}.', { food: money(r.food), payroll: money(r.payroll), realloc: money(r.realloc), sub: money(r.subYr), net: money(r.netEcon) }));
    };

    const touched = () => once('roi', () => track('calculator_interaction', { calculator: 'roi' }));
    Object.keys(DEF).forEach((k) => {
      const num = document.getElementById(`${k}-n`);
      const range = document.getElementById(k);
      if (!num) return;
      const [min, max, int] = LIM[k];
      binds[k] = window.mvBind({ num, range, min, max, int, onChange: (v) => { st[k] = v; touched(); render(); } });
    });
    $$('input[name="basis"]', roiEl).forEach((r) => r.addEventListener('change', () => { st.basis = r.value; touched(); render(); }));
    $('[data-roi-reset]', roiEl)?.addEventListener('click', () => {
      Object.entries(DEF).forEach(([k, v]) => binds[k]?.set(v));
      $('input[name="basis"][value="per"]', roiEl).checked = true;
      st.basis = 'per';
      render();
    });
    render();
  }

  /* ---------------- Break-even calculator ---------------- */
  const be = $('#break-even');
  if (be) {
    const rateInput = $('#be-rate-n', be);
    const rows = $$('#be-rows tr', be);
    const render = (rate) => {
      $('#be-out', be).textContent = fmtMinutes(minutesToBreakEven(rate));
      $('#be-sub', be).textContent = T('At {price}/month and ${rate}/hour.', { price: money(monthlyPrice), rate });
      rows.forEach((row) => {
        const selected = Number(row.dataset.rate) === rate;
        row.classList.toggle('sel', selected);
        if (selected) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
      });
    };
    rows.forEach((row) => {
      const rate = Number(row.dataset.rate);
      $('.be-min', row).textContent = fmtMinutes(minutesToBreakEven(rate));
    });
    const touched = () => once('be', () => track('calculator_interaction', { calculator: 'break_even' }));
    window.mvBind({ num: rateInput, range: $('#be-rate', be), min: 1, max: 200, onChange: (rate) => { touched(); render(rate); } });
    render(rateInput.valueAsNumber);
  }
})();

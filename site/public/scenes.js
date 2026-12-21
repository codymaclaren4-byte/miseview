/* MiseView homepage scenes.
   Normal page scrolling drives every scene (no scroll hijacking): each [data-scene] is a tall track with a sticky
   stage, and its progress p (0 → 1) is written to --p and handed to the scene's renderer. All numbers are the same
   illustrative sample (fictional restaurant) used across the site. Reduced motion: final states, no pinning. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement;
  const fx = root.classList.contains('fx');
  const finePointer = matchMedia('(pointer: fine)').matches;
  const track = window.mvTrack || (() => {});
  const T = window.mvT || ((x, v) => (v ? x.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : x));
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const seg = (p, a, b) => clamp((p - a) / (b - a));              // 0→1 while p moves from a to b
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const usd = (n, d = 2) => '$' + n.toFixed(d).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const pct = (n) => n.toFixed(1) + '%';
  const once = (() => { const s = new Set(); return (k, f) => { if (!s.has(k)) { s.add(k); f(); } }; })();

  // Sample menu (same as the demo): plate cost = lb of chicken × price + everything else.
  const MENU = [
    { n: 'Chicken sandwich', price: 13.25, lb: 0.5, other: 2.035, vol: 1100 },
    { n: 'Chicken tenders', price: 12.0, lb: 0.6, other: 1.2, vol: 800 },
    { n: 'Grilled chicken salad', price: 14.5, lb: 0.375, other: 2.09875, vol: 450 },
  ];
  const BASE = 2.12, NEW = 2.35, TARGET = 28;
  const cost = (it, p) => it.lb * p + it.other;
  const margin = (it, p) => (1 - cost(it, p) / it.price) * 100;
  const monthly = (p) => -MENU.reduce((s, it) => s + it.vol * it.lb * (p - BASE), 0);

  /* ---------- reading progress + chapter bar ---------- */
  const bar = $('.read-progress');
  const chapters = $$('.chapter-bar a[href^="#"]').map((a) => ({ a, el: document.getElementById(a.hash.slice(1)) })).filter((c) => c.el);

  /* ---------- scenes ---------- */
  /* ---------- hero chart (illustrative: a fictional restaurant, 12 weeks) ---------- */
  // [sales, food cost %] per week. Week 6: chicken up 10.8%; week 8: flagged and re-priced.
  const WEEKS = [[18200, 28.6], [18900, 28.4], [18400, 28.9], [19600, 28.5], [20100, 28.7], [19400, 31.4],
    [19800, 31.1], [20400, 29.6], [19900, 28.6], [20600, 28.3], [21200, 28.2], [20800, 28.1]];
  const kept = (w) => w[0] * (1 - w[1] / 100);
  const money0 = (n) => "$" + Math.round(n).toLocaleString("en-US");
  const NS = "http://www.w3.org/2000/svg";
  const mk = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent && parent.appendChild(e); return e; };
  const Y_MAX = 24000, GAP = 2, R = 4;
  function chartBuild(chart) {
    const svg = $("[data-plot]", chart), plot = $(".hc-plot", chart);
    const W = plot.clientWidth || 600, H = plot.clientHeight || 240;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.textContent = "";
    const grid = mk("g", { class: "grid" }, svg);
    [0.333, 0.667, 1].forEach((f) => mk("line", { x1: 0, x2: W, y1: H - H * f * (Y_MAX / Y_MAX), y2: H - H * f }, grid));
    const n = WEEKS.length, bw = (W - (n - 1) * 8) / n;
    chart._bars = WEEKS.map((w, i) => {
      const gEl = mk("g", { class: w[1] > 30 ? "wk spike" : "wk" }, svg);
      const x = i * (bw + 8);
      return { g: gEl, fc: mk("rect", { class: "fc", x, width: bw, y: H, height: 0 }, gEl), kp: mk("path", { class: "kept", d: "" }, gEl), x, bw, H, w, hit: mk("rect", { class: "hit", x: x - 4, width: bw + 8, y: 0, height: H, "data-i": i }, gEl) };
    });
    chart._W = W; chart._H = H;
    // hover: one tooltip per week (sales, food cost, kept)
    if (!chart._hover) {
      chart._hover = true;
      const tip = $(".hc-tip", chart);
      svg.addEventListener("pointermove", (e) => {
        const i = Number(e.target.getAttribute && e.target.getAttribute("data-i"));
        if (!Number.isInteger(i) || !chart._g || chart._g[i] < 1) { tip.hidden = true; plot.classList.remove("hovering"); return; }
        const b = chart._bars[i], w = b.w;
        chart._bars.forEach((x, j) => x.g.classList.toggle("hover", j === i));
        plot.classList.add("hovering");
        tip.innerHTML = `<b>${T('Week {n}', { n: i + 1 })}</b><span>${T('Sales {v}', { v: money0(w[0]) })}</span><span>${T('Food cost {v}', { v: w[1].toFixed(1) + '%' })}</span><span>${T('Kept {v}', { v: money0(kept(w)) })}</span>`;
        tip.style.setProperty("--x", ((b.x + b.bw / 2) / chart._W * 100).toFixed(2) + "%");
        tip.hidden = false;
      });
      svg.addEventListener("pointerleave", () => { tip.hidden = true; plot.classList.remove("hovering"); chart._bars.forEach((x) => x.g.classList.remove("hover")); });
    }
  }
  function chartDraw(chart, grow) {
    if (!chart._bars) return;
    chart._g = grow;
    let total = 0, latest = -1;
    chart._bars.forEach((b, i) => {
      const gr = grow[i], full = (b.w[0] / Y_MAX) * b.H * gr;
      const fcH = full * (b.w[1] / 100), kH = Math.max(0, full - fcH - (gr > 0 ? GAP : 0));
      b.fc.setAttribute("y", (b.H - fcH).toFixed(1)); b.fc.setAttribute("height", fcH.toFixed(1));
      const top = b.H - fcH - GAP - kH, r = Math.min(R, kH / 2, b.bw / 2), x = b.x, w = b.bw;
      b.kp.setAttribute("d", kH > 0.5 ? `M${x},${top + kH}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${top + kH}Z` : "");
      total += kept(b.w) * gr;
      if (gr > 0.5) latest = i;
    });
    $("[data-kept]", chart).textContent = money0(total);
    const fc = $("[data-fc]", chart);
    fc.textContent = latest < 0 ? "—" : WEEKS[latest][1].toFixed(1) + "%";
    fc.classList.toggle("hot", latest >= 0 && WEEKS[latest][1] > 30);
    $$(".hc-note", chart).forEach((n) => {
      const i = Number(n.dataset.note), b = chart._bars[i];
      const on = grow[i] >= 1 && !(i === 5 && grow[7] >= 1);
      n.classList.toggle("on", on);
      n.style.setProperty("--x", ((b.x + b.bw / 2) / chart._W * 100).toFixed(2) + "%");
      n.style.setProperty("--h", ((b.w[0] / Y_MAX) * 100).toFixed(2) + "%");
    });
  }

  const renderers = {
    /* Hero: the real photo (orders coming in), then what the restaurant kept. p 0→0.3 the headline steps aside and the
       photo settles back; p 0.24→0.7 twelve weeks of sales build bar by bar, split into food cost and what was kept;
       a chicken price jump in week 6 shows as food cost growing, and week 8 recovers. Illustrative numbers. */
    hero(el, p) {
      const photo = el._ph || (el._ph = $(".h-photo", el));
      const frameEl = $(".h-frame", el), copy = $(".h-copy", el), dim = $(".h-dim", el), chart = $(".h-chart", el);
      const cw = photo.clientWidth, ch = photo.clientHeight;
      if (!el._g || el._g.cw !== cw || el._g.ch !== ch) {
        const AR = 2000 / 2500;                                                  // the photo is portrait
        const tall = cw / ch < 1;
        let W, H, ox, oy;
        if (tall) { W = Math.max(cw, ch * AR); H = W / AR; ox = (cw - W) / 2; oy = (ch - H) * 0.3; }      // fills the screen
        else { H = ch * 1.12; W = H * AR; ox = cw - W * 0.97; oy = -(H - ch) * 0.4; }                    // sits right, full height
        frameEl.style.width = W + "px"; frameEl.style.height = H + "px";
        el._g = { cw, ch, tall, W, H, ox, oy };
        chartBuild(chart);
      }
      const g = el._g;
      // the photo settles back and darkens a little, so the chart reads on top of it
      const settle = ease(seg(p, 0.06, 0.4));
      const sc = 1 + 0.05 * settle;
      frameEl.style.transform = `translate3d(${(g.ox - (sc - 1) * g.W / 2 + (g.tall ? 0 : settle * g.cw * 0.03)).toFixed(1)}px, ${(g.oy - (sc - 1) * g.H / 2).toFixed(1)}px, 0) scale(${sc.toFixed(4)})`;
      dim.style.opacity = ((g.tall ? 0.62 : 0.25) * seg(p, 0.1, 0.32)).toFixed(3);
      // the headline steps aside (one motion, not a cut)
      const out = seg(p, 0.06, 0.3);
      copy.style.transform = `translate3d(0, ${(ease(out) * g.ch * 0.3).toFixed(1)}px, 0)`;
      copy.style.opacity = (1 - out).toFixed(3);
      copy.style.visibility = out >= 1 ? "hidden" : "";
      // the chart rises in where the headline was, then fills week by week
      const cin = ease(seg(p, 0.16, 0.3));
      chart.style.opacity = cin.toFixed(3);
      chart.style.setProperty("--cy", ((1 - cin) * 40).toFixed(1) + "px");
      chart.classList.toggle("on", cin > 0.01);
      chartDraw(chart, WEEKS.map((_, i) => ease(seg(p, 0.24 + i * 0.038, 0.31 + i * 0.038))));
      if (p > 0.72) once("hero", () => track("story_progress", { step: "hero" }));
    },
    statement(el, p) {
      const words = el._w || (el._w = $$('.w', el));
      const lit = Math.round(seg(p, 0.08, 0.8) * words.length);
      words.forEach((w, i) => w.classList.toggle('lit', i < lit));
    },
    scan(el, p) {
      const lines = el._l || (el._l = $$('.paper .ln', el));
      const chips = el._c || (el._c = $$('.xchip', el));
      const paper = $('.paper', el);
      const s = seg(p, 0.06, 0.78);
      paper.style.setProperty('--scan', s.toFixed(4));
      paper.style.setProperty('--scan-on', p > 0.03 && p < 0.86 ? '1' : '0');
      const read = Math.floor(s * lines.length + 0.0001);
      lines.forEach((l, i) => l.classList.toggle('read', i < read));
      chips.forEach((c, i) => c.classList.toggle('on', i < read || (c.classList.contains('check') && p > 0.84)));
      const n = $('[data-lines]', el); if (n) n.textContent = String(Math.min(read, lines.length));
      const t = $('[data-secs]', el); if (t) t.textContent = p > 0.84 ? T('Done') : read ? T('Reading…') : T('Ready');
      if (p > 0.84) once('scan', () => track('story_progress', { step: 'scan' }));
    },
    ripple(el, p) {
      const t = ease(seg(p, 0.12, 0.7));
      const price = lerp(BASE, NEW, t);
      $('[data-price]', el).textContent = usd(price);
      $('[data-price-delta]', el).textContent = t > 0.01 ? T('▲ {pct} since last invoice', { pct: pct((price / BASE - 1) * 100) }) : T('last invoice');
      $$('.plate', el).forEach((pl, i) => {
        const it = MENU[i];
        const m = margin(it, price);
        $('[data-cost]', pl).textContent = usd(cost(it, price));
        $('[data-margin]', pl).textContent = pct(m);
        pl.style.setProperty('--m', (m / 100).toFixed(4));
        const hit = t > 0.98;
        if (hit && !pl._hit) { pl._hit = true; pl.classList.remove('hit'); void pl.offsetWidth; pl.classList.add('hit'); }
        if (!hit) { pl._hit = false; pl.classList.remove('hit'); }
      });
      $('[data-month]', el).textContent = (monthly(price) < -0.5 ? '−' : '') + usd(Math.abs(monthly(price)), 0);
      if (t > 0.98) once('ripple', () => track('story_progress', { step: 'ripple' }));
    },
    margin(el, p) {
      const t = ease(seg(p, 0.1, 0.7));
      const C = 2 * Math.PI * 200;
      const costShare = 0.242, profitShare = 0.758;
      const ringC = $('.cost', el), ringP = $('.profit', el);
      ringC.style.strokeDasharray = `${C * costShare * t} ${C}`;
      ringP.style.strokeDasharray = `${C * profitShare * t} ${C}`;
      ringP.style.strokeDashoffset = String(-C * costShare * t);
      $('[data-ring]', el).textContent = pct(75.8 * t);
      $('[data-gp]', el).textContent = usd(10.04 * t);
    },
    leak(el, p) {
      const tr = $('.leak-track', el);
      el.style.setProperty('--p', seg(p, 0.05, 0.95).toFixed(4));
      if (!el._shift || el._w !== innerWidth) { el._w = innerWidth; el._shift = Math.max(0, tr.scrollWidth - innerWidth); el.style.setProperty('--leak-shift', el._shift + 'px'); }
    },
  };

  const scenes = $$('[data-scene]').map((el) => ({ el, fn: renderers[el.dataset.scene] })).filter((s) => s.fn);

  // "Finished" means the end of a scene, except the hero, whose resting state is its first frame.
  const rest = (el) => (el.dataset.scene === 'hero' ? 0 : 1);
  const finalState = () => scenes.forEach(({ el, fn }) => fn(el, rest(el)));

  // A scene whose content doesn't fit the screen (short phones, big text) isn't pinned: it shows its finished state
  // in normal flow, so nothing is ever cut off.
  const fit = () => {
    if (!fx) return;
    scenes.forEach((s) => {
      s.el.classList.remove('unpin');
      s.el._top = null;
      const stage = s.el.firstElementChild;
      s.unpinned = s.el.dataset.scene !== 'hero' && stage.scrollHeight > stage.clientHeight + 2;
      s.el.classList.toggle('unpin', s.unpinned);
      if (s.unpinned) s.fn(s.el, rest(s.el));
    });
  };
  fit();

  let ticking = false;
  const frame = () => {
    ticking = false;
    const vh = innerHeight;
    if (bar) bar.style.setProperty('--read', (scrollY / Math.max(1, document.documentElement.scrollHeight - vh)).toFixed(4));
    if (fx) {
      for (const { el, fn, unpinned } of scenes) {
        if (unpinned) continue;
        const r = el.getBoundingClientRect();
        if (r.bottom < -vh || r.top > vh * 1.5) continue;
        const stage = el.firstElementChild;
        const span = Math.max(1, r.height - stage.offsetHeight);
        if (el._top == null) el._top = parseFloat(getComputedStyle(stage).top) || 0;
        fn(el, clamp((el._top - r.top) / span));
      }
    }
    // chapter bar: last chapter whose top has passed the middle of the screen
    let on = null;
    for (const c of chapters) if (c.el.getBoundingClientRect().top < vh * 0.45) on = c;
    chapters.forEach((c) => c.a.classList.toggle('on', c === on));
  };
  const request = () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } };
  if (!fx) finalState();
  frame();
  addEventListener('scroll', request, { passive: true });
  let resizeT = 0;
  addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => { scenes.forEach(({ el }) => { el._shift = 0; }); fit(); request(); }, 150);
  });
  document.fonts?.ready.then(() => { fit(); request(); });

  /* ---------- magnetic buttons (mouse only) ---------- */
  if (fx && finePointer) {
    $$('[data-magnetic]').forEach((b) => {
      b.addEventListener('pointermove', (e) => {
        const r = b.getBoundingClientRect();
        b.style.transform = `translate(${((e.clientX - r.left) / r.width - 0.5) * 10}px, ${((e.clientY - r.top) / r.height - 0.5) * 8}px)`;
      });
      b.addEventListener('pointerleave', () => { b.style.transform = ''; });
    });
  }

  /* ---------- reveal on view + count-ups ---------- */
  const countUp = (el) => {
    const to = parseFloat(el.dataset.count), dec = Number(el.dataset.dec || 0), pre = el.dataset.pre || '', suf = el.dataset.suf || '';
    const fmt = (v) => pre + v.toFixed(dec).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + suf;
    if (!fx) { el.textContent = fmt(to); return; }
    const t0 = performance.now();
    const step = (now) => { const t = Math.min(1, (now - t0) / 1400); el.textContent = fmt(to * ease(t)); if (t < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return;
      e.target.classList.add('in');
      $$('[data-count]', e.target).forEach(countUp);
      if (e.target.matches('[data-count]')) countUp(e.target);
      io.unobserve(e.target);
    }), { rootMargin: '0px 0px -12% 0px' });
    $$('[data-reveal], [data-count-group]').forEach((el) => io.observe(el));
  } else {
    $$('[data-reveal]').forEach((el) => el.classList.add('in'));
    $$('[data-count]').forEach(countUp);
  }

  /* ---------- toy: drag the chicken price ---------- */
  const toy = $('[data-toy]');
  if (toy) {
    const range = $('.toy-range', toy);
    const out = $('[data-toy-price]', toy);
    const total = $('[data-toy-total]', toy);
    const dishes = $$('.toy-dish', toy);
    const render = () => {
      const p = range.valueAsNumber;
      out.textContent = usd(p);
      const fill = ((p - Number(range.min)) / (Number(range.max) - Number(range.min))) * 100;
      range.style.setProperty('--fill', fill.toFixed(1) + '%');
      range.setAttribute('aria-valuetext', T('{price} per pound', { price: usd(p) }));
      dishes.forEach((d, i) => {
        const it = MENU[i];
        const fc = (cost(it, p) / it.price) * 100;
        $('.m', d).textContent = pct(100 - fc);
        $('.s', d).textContent = T('cost {cost} · food cost {fc}', { cost: usd(cost(it, p)), fc: pct(fc) });
        const state = fc <= TARGET ? 'healthy' : fc <= TARGET + 4 ? 'watch' : 'review';
        d.dataset.state = state;
        $('.st', d).textContent = state === 'healthy' ? T('Healthy') : state === 'watch' ? T('Watch') : T('Review price');
      });
      const m = monthly(p);
      total.textContent = (m < -0.5 ? '−' : m > 0.5 ? '+' : '') + usd(Math.abs(m), 0);
      total.classList.toggle('neg', m < -0.5);
      total.classList.toggle('pos', m > 0.5);
    };
    range.addEventListener('input', () => { render(); once('toy', () => track('calculator_interaction', { calculator: 'chicken_toy' })); });
    render();
  }
})();

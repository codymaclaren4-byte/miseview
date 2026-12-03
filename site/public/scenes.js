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
  const renderers = {
    /* Hero: one continuous shot. p 0→0.7 the camera pushes into the invoice line under the viewfinder while the
       headline steps aside; the tag grows into a card (what was read, then what it re-costed); p 0.72→0.9 match cut
       to the close-up of the same line, which hands over to the line-by-line scan below. */
    hero(el, p) {
      const photo = el._ph || (el._ph = $('.h-photo', el));
      const frameEl = $('.h-frame', el), lock = $('.h-lock', el), card = $('.h-card', el), copy = $('.h-copy', el), close = $('.h-close', el);
      const cw = photo.clientWidth, ch = photo.clientHeight;
      if (!el._g || el._g.cw !== cw || el._g.ch !== ch) {
        const tall = matchMedia('(max-aspect-ratio: 4/5)').matches;          // same rule as the <picture> source
        const ar = tall ? 941 / 1672 : 1672 / 941;
        const W = Math.max(cw, ch * ar), H = W / ar;                          // "cover", done here so the lock can follow
        const [lx, ly, lw, lh] = lock.dataset[tall ? 'tall' : 'wide'].split(',').map(Number);
        lock.style.setProperty('--lx', lx + '%'); lock.style.setProperty('--ly', ly + '%');
        lock.style.setProperty('--lw', lw + '%'); lock.style.setProperty('--lh', lh + '%');
        frameEl.style.width = W + 'px'; frameEl.style.height = H + 'px';
        el._g = { cw, ch, tall, ox: (cw - W) / 2, oy: (ch - H) / 2, lx: W * lx / 100, ly: H * ly / 100, lw: W * lw / 100, lh: H * lh / 100 };
        el._rows = $$('.h-row', el);
      }
      const g = el._g;
      const z = ease(seg(p, 0.08, 0.7));
      const s = lerp(1, Math.min(4, (g.tall ? 0.86 : 0.6) * g.cw / g.lw), z);
      const lcx = g.lx + g.lw / 2, lcy = g.ly + g.lh / 2;
      const tx = lerp(g.ox + lcx, g.cw * 0.5, z) - s * lcx;
      const ty = lerp(g.oy + lcy, g.ch * (g.tall ? 0.34 : 0.4), z) - s * lcy;
      frameEl.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${s.toFixed(4)})`;
      // the card hangs under the viewfinder wherever the camera puts it
      const cardW = card.offsetWidth || 280;
      // at rest it waits in the dark beside the paper (wide) or under the line (tall); then slides under the line
      const leftOf = !g.tall && tx + s * g.lx - cardW - 28 > 16;
      const k = leftOf ? ease(seg(p, 0.12, 0.5)) : 1;
      // during the match cut it glides to the lower left, clear of the close-up's chicken line
      const mc = ease(seg(p, 0.7, 0.9)), cardH = card.offsetHeight || 200;
      const cx = lerp(clamp(lerp(tx + s * g.lx - cardW - 28, tx + s * g.lx, k), 16, g.cw - cardW - 16), Math.max(16, g.cw * 0.06), mc);
      const cy = lerp(Math.min(lerp(ty + s * g.ly - 6, ty + s * (g.ly + g.lh) + 16, k), g.ch - cardH - 16), g.ch - cardH - 28, mc);
      card.style.setProperty('--cx', cx.toFixed(1) + 'px');
      card.style.setProperty('--cy', cy.toFixed(1) + 'px');
      if (g.tall) card.style.opacity = seg(p, 0.03, 0.12).toFixed(3);    // on phones the tag appears once you scroll
      el._rows.forEach((r) => r.classList.toggle('on', p >= Number(r.dataset.at)));
      // the headline steps aside as the camera moves in (one motion, not a cut)
      const out = seg(p, 0.06, 0.34);
      copy.style.transform = `translate3d(0, ${(ease(out) * g.ch * 0.3).toFixed(1)}px, 0)`;
      copy.style.opacity = (1 - out).toFixed(3);
      copy.style.visibility = out >= 1 ? 'hidden' : '';
      // match cut: the same line, close up
      const m = seg(p, 0.72, 0.9);
      close.style.opacity = m.toFixed(3);
      close.style.setProperty('--cs', lerp(1.14, 1, seg(p, 0.72, 1)).toFixed(4));
      if (p > 0.9) once('hero', () => track('story_progress', { step: 'hero' }));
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
      const t = $('[data-secs]', el); if (t) t.textContent = p > 0.84 ? 'Done' : read ? 'Reading…' : 'Ready';
      if (p > 0.84) once('scan', () => track('story_progress', { step: 'scan' }));
    },
    ripple(el, p) {
      const t = ease(seg(p, 0.12, 0.7));
      const price = lerp(BASE, NEW, t);
      $('[data-price]', el).textContent = usd(price);
      $('[data-price-delta]', el).textContent = t > 0.01 ? `▲ ${pct((price / BASE - 1) * 100)} since last invoice` : 'last invoice';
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
      range.setAttribute('aria-valuetext', `${usd(p)} per pound`);
      dishes.forEach((d, i) => {
        const it = MENU[i];
        const fc = (cost(it, p) / it.price) * 100;
        $('.m', d).textContent = pct(100 - fc);
        $('.s', d).textContent = `cost ${usd(cost(it, p))} · food cost ${pct(fc)}`;
        const state = fc <= TARGET ? 'healthy' : fc <= TARGET + 4 ? 'watch' : 'review';
        d.dataset.state = state;
        $('.st', d).textContent = state === 'healthy' ? 'Healthy' : state === 'watch' ? 'Watch' : 'Review price';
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

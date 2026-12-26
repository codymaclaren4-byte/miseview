// Dashboard demo (/demo). One pinned recreation of the dashboard that changes page as the visitor scrolls the chapters.
// Each page plays a short CSS scene, numbers count, then gold focus corners glide between that page's highlights.
// Frame budget: scroll work is one read pass per animation frame (5 rects); everything that moves is transform/opacity;
// counters touch a few text nodes; nothing runs while the demo is off screen or the tab is hidden.
(() => {
  const story = document.querySelector('[data-story]');
  if (!story) return;
  const device = story.querySelector('.device');
  const inner = story.querySelector('.dev-in');
  const steps = [...story.querySelectorAll('.step')];
  const pages = [...story.querySelectorAll('.pg')];
  const urls = [...story.querySelectorAll('.a-url .u')];
  const ind = story.querySelector('.a-ind');
  const focus = story.querySelector('.focus');
  const corners = ['tl', 'tr', 'bl', 'br'].map((c) => focus.querySelector('.' + c));
  const chip = focus.querySelector('.chip');
  const motion = document.documentElement.classList.contains('fx');
  const fmt = window.mvFmt || {};
  const F = {
    money2: (v) => '$' + v.toFixed(2),
    pct1: (v) => v.toFixed(1) + '%',
    plus: (v) => (v < 0 ? '−$' : '+$') + Math.round(Math.abs(v)),
  };
  story.classList.add('live');

  let scale = 1, cur = -1, visible = false, timers = [], raf = 0, focusIx = 0;

  // ----- size: the replica is drawn at a fixed width and scaled to fit -----
  function layout() {
    const narrow = innerWidth < 1100;
    device.style.maxWidth = '';
    let w = device.parentElement.clientWidth, W, h;
    const fit = () => {
      story.classList.toggle('compact', w < 640);
      W = w < 640 ? 820 : 1040;
      inner.style.width = W + 'px';
      scale = Math.min(1, w / W);
      h = inner.offsetHeight * scale;
    };
    fit();
    // pinned above the text on smaller screens: keep it to about half the screen height
    for (let k = 0; k < 3 && narrow && h > innerHeight * 0.5 + 1 && w > 300; k++) { w = Math.max(300, w * innerHeight * 0.5 / h); device.style.maxWidth = w + 'px'; fit(); }
    inner.style.transform = `scale(${scale})`;
    device.style.height = h + 'px';
    story.style.setProperty('--dh', h + 'px');
    if (cur >= 0) { placeInd(cur, true); if (focus.classList.contains('on')) spot(focusIx, true); }
  }

  // ----- sidebar indicator -----
  function placeInd(i, snap) {
    const item = story.querySelector(`.a-item[data-nav="${pages[i].dataset.nav}"]`);
    story.querySelectorAll('.a-item.on').forEach((e) => e.classList.remove('on'));
    if (!item) return;
    item.classList.add('on');
    if (snap) ind.style.transition = 'none';
    ind.style.height = item.offsetHeight + 'px';
    ind.style.transform = `translateY(${item.offsetTop}px)`;
    if (snap) { ind.offsetWidth; ind.style.transition = ''; }
  }

  // ----- counters: data-seq="v@ms,v@ms…" animates between values, each step starting at its time -----
  function runCounters(pg) {
    const els = [...pg.querySelectorAll('.cnt')].map((el) => {
      const seq = el.dataset.seq.split(',').map((s) => s.split('@').map(Number));
      const f = F[el.dataset.fmt] || fmt[el.dataset.fmt] || String;
      return { el, seq, f, last: '' };
    });
    if (!els.length) return;
    const DUR = 750, t0 = performance.now();
    const ease = (x) => 1 - Math.pow(1 - x, 3);
    const tick = (now) => {
      const t = now - t0;
      let busy = false;
      for (const c of els) {
        let v = c.seq[0][0];
        for (let k = 1; k < c.seq.length; k++) {
          const [to, at] = c.seq[k];
          if (t < at) { busy = true; break; }
          const p = Math.min(1, (t - at) / DUR);
          v = c.seq[k - 1][0] + (to - c.seq[k - 1][0]) * ease(p);
          if (p < 1) { busy = true; break; }
        }
        const s = c.f(v);
        if (s !== c.last) { c.el.textContent = s; c.last = s; }
      }
      raf = busy ? requestAnimationFrame(tick) : 0;
    };
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }
  function finishCounters(pg) {
    pg.querySelectorAll('.cnt').forEach((el) => {
      const seq = el.dataset.seq.split(',');
      const v = Number(seq[seq.length - 1].split('@')[0]);
      el.textContent = (F[el.dataset.fmt] || fmt[el.dataset.fmt] || String)(v);
    });
  }

  // ----- focus corners + caption, cycling through the active chapter's highlights -----
  function notes(i) { return [...steps[i].querySelectorAll('.notes li')]; }
  function spot(k, snap) {
    const list = notes(cur);
    if (!list.length) return;
    focusIx = k % list.length;
    const li = list[focusIx];
    list.forEach((n) => n.classList.toggle('on', n === li));
    const t = pages[cur].querySelector(`[data-co="${li.dataset.for}"]`);
    if (!t) return;
    const d = device.getBoundingClientRect(), r = t.getBoundingClientRect();
    const pad = 6, x = r.left - d.left - pad, y = r.top - d.top - pad, w = r.width + pad * 2, h = r.height + pad * 2;
    if (snap) focus.classList.add('snap');
    corners[0].style.transform = `translate(${x}px,${y}px)`;
    corners[1].style.transform = `translate(${x + w - 14}px,${y}px)`;
    corners[2].style.transform = `translate(${x}px,${y + h - 14}px)`;
    corners[3].style.transform = `translate(${x + w - 14}px,${y + h - 14}px)`;
    const placeChip = () => {
      chip.innerHTML = `<span class="k">${String(focusIx + 1).padStart(2, '0')}</span>`;
      chip.append(li.querySelector('b').textContent);
      const cw = chip.offsetWidth, ch = chip.offsetHeight;
      const cx = Math.max(8, Math.min(d.width - cw - 8, x + w - cw));
      const below = y + h + 8 + ch < d.height - 6;
      const cy = below ? y + h + 8 : Math.max(8, y - ch - 8);
      chip.style.transform = `translate(${cx}px,${cy}px)`;
      chip.classList.remove('out');
    };
    if (snap || !focus.classList.contains('on')) placeChip();
    else { chip.classList.add('out'); later(placeChip, 220); }
    focus.classList.add('on');
    if (snap) { focus.offsetWidth; focus.classList.remove('snap'); }
  }

  // ----- timers that belong to the current page (cleared when it changes or goes off screen) -----
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }
  function startCycle(delay) {
    later(function next() {
      if (!visible || document.hidden) return;
      spot(focusIx + 1);
      later(next, 2800);
    }, delay);
  }

  function show(i, replay) {
    if (i === cur && !replay) return;
    const prev = cur;
    cur = i;
    clearTimers();
    focus.classList.remove('on');
    chip.classList.add('out');
    steps.forEach((s, k) => s.classList.toggle('on', k === i));
    urls.forEach((u, k) => u.classList.toggle('on', k === i));
    story.querySelectorAll('.notes li.on').forEach((n) => n.classList.remove('on'));
    placeInd(i, prev < 0);
    pages.forEach((p, k) => { p.classList.toggle('on', k === i); if (k !== i) p.classList.remove('play'); });
    const pg = pages[i];
    if (motion) {
      pg.classList.remove('play');
      pg.offsetWidth;                // restart this page's scene
      pg.classList.add('play');
      runCounters(pg);
    } else finishCounters(pg);
    const intro = motion ? +pg.dataset.intro : 0;
    later(() => { focusIx = 0; spot(0, true); startCycle(2800); }, intro + (motion ? 150 : 0));
  }

  // ----- which chapter is active: the last one whose top has passed the reading line -----
  let ticking = false;
  function pick() {
    ticking = false;
    if (!visible) return;
    const wide = innerWidth >= 1100;
    const devBottom = wide ? 0 : device.getBoundingClientRect().bottom;
    const line = wide ? innerHeight * 0.5 : devBottom + (innerHeight - devBottom) * 0.5;
    let i = 0;
    for (let k = 0; k < steps.length; k++) if (steps[k].getBoundingClientRect().top <= line) i = k;
    show(i);
  }
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(pick); } };

  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible) {
      story.classList.add('is-in');
      if (cur < 0) { show(0); }
      else if (!timers.length) startCycle(600);
      pick();
    } else { clearTimers(); }
  }, { threshold: 0.08 }).observe(story);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && visible && cur >= 0 && !timers.length) startCycle(800); });
  addEventListener('scroll', onScroll, { passive: true });
  new ResizeObserver(layout).observe(device.parentElement);
  addEventListener('resize', layout);
  layout();
  document.fonts && document.fonts.ready.then(layout);
})();

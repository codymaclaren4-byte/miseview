/* MiseView sample demonstration.
   Replays pre-set results for a fictional invoice. Nothing is uploaded and no
   AI processing happens here; the live scanner lives at /demo#scan. */
(() => {
  'use strict';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const track = window.mvTrack || (() => {});
  const T = window.mvT || ((x) => x);
  const m2 = (n) => '$' + n.toFixed(2);
  const money = (n) => (n < -0.5 ? '−' : n > 0.5 ? '+' : '') + '$' + Math.round(Math.abs(n)).toLocaleString('en-US');

  const LINES = [
    { ing: T('Chicken breast, boneless'), desc: 'CHKN BRST BNLS SKLS', pack: '4/10 LB', total: 94.0, unit: 2.35, base: T('lb'), prev: 2.12 },
    { ing: T('Brioche buns, 4"'), desc: 'BUN BRIOCHE 4IN', pack: '4/12 CT', total: 28.8, unit: 0.6, base: T('ea'), prev: 0.56 },
    { ing: T('Mayonnaise, heavy duty'), desc: 'MAYO HVY DTY', pack: '4/1 GAL', total: 49.2, unit: 12.3, base: T('gal'), prev: 11.4 },
    { ing: T('All-purpose flour'), desc: 'FLOUR AP BLEACHED', pack: '50 LB', total: 21.5, unit: 0.43, base: T('lb'), prev: 0.43 },
    { ing: T('Canola fry oil'), desc: 'OIL CANOLA FRY', pack: '35 LB', total: 38.15, unit: 1.09, base: T('lb'), prev: 1.09 },
  ];
  const RECIPE = [
    [T('Chicken breast'), T('8 oz'), 1.06, 1.18],
    [T('Brioche bun'), T('1 ea'), 0.56, 0.6],
    [T('Breading'), T('flour, buttermilk, oil'), 0.72, 0.72],
    [T('Pickles'), T('2 oz'), 0.36, 0.36],
    [T('Seasoning'), T('0.4 oz'), 0.21, 0.21],
    [T('Mayonnaise'), T('1.5 fl oz'), 0.13, 0.14],
  ];
  const MENU = [
    { n: T('Chicken sandwich'), price: 13.25, lb: 0.5, other: 2.035, vol: 1100 },
    { n: T('Chicken tenders'), price: 12.0, lb: 0.6, other: 1.2, vol: 800 },
    { n: T('Grilled chicken salad'), price: 14.5, lb: 0.375, other: 2.09875, vol: 450 },
    { n: T('Smash burger'), price: 14.0, lb: 0, other: 3.95, vol: 900 },
  ];
  const BASE = 2.12;

  document.querySelectorAll('[data-demo]').forEach((root) => {
    const q = (s) => root.querySelector(s);
    const loc = root.dataset.trackLocation || 'demo';
    const paper = q('.paper');
    const runBtn = q('[data-demo-run]');
    const resetBtn = q('[data-demo-reset]');
    const steps = [...root.querySelectorAll('.demo-steps li')];
    const setStep = (n) => steps.forEach((li, i) => { li.classList.toggle('on', i === n - 1); li.classList.toggle('done', i < n - 1); });
    let timers = [];
    const later = (fn, ms) => timers.push(setTimeout(fn, reduce ? 0 : ms));

    const change = (now, prev) => {
      const pct = ((now - prev) / prev) * 100;
      if (Math.abs(pct) < 0.05) return `<span class="tag">${T('No change')}</span>`;
      return `<span class="tag ${pct > 0 ? 'up' : 'down'}">${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%</span>`;
    };

    const run = () => {
      runBtn.disabled = true;
      runBtn.textContent = T('Reading sample invoice…');
      paper.classList.remove('scanning'); void paper.offsetWidth; paper.classList.add('scanning');
      const hl = [...paper.querySelectorAll('.line-hl')];
      hl.forEach((tr, i) => later(() => { hl.forEach((x) => x.classList.remove('on')); tr.classList.add('on'); }, 200 + i * 260));
      later(() => {
        hl.forEach((x) => x.classList.remove('on'));
        q('[data-demo-empty]').hidden = true;
        q('[data-demo-extract]').hidden = false;
        q('[data-demo-rows]').innerHTML = LINES.map((l, i) => `<tr class="enter" style="--i:${i}"><td><b>${l.ing}</b><small>${l.desc}</small></td><td>${l.pack}</td><td class="r">${m2(l.total)}</td><td class="r"><b>${m2(l.unit)}</b>/${l.base}</td><td class="r">${change(l.unit, l.prev)}</td></tr>`).join('');
        runBtn.hidden = true;
        resetBtn.hidden = false;
        runBtn.disabled = false;
        runBtn.textContent = T('Run sample extraction');
        setStep(2);
        track('demo_interaction', { step: 2, location: loc });
      }, 1600);
    };

    const apply = () => {
      q('[data-demo-recipe]').hidden = false;
      q('[data-demo-recipe-rows]').innerHTML = RECIPE.map(([n, qty, a, b], i) => `<tr class="enter" style="--i:${i}"><td>${n}</td><td>${qty}</td><td class="r muted">${m2(a)}</td><td class="r">${b !== a ? `<b>${m2(b)}</b>` : m2(b)}</td></tr>`).join('') +
        `<tr class="enter" style="--i:6"><td><b>${T('Total')}</b></td><td></td><td class="r muted">$3.04</td><td class="r"><b>$3.21</b></td></tr>`;
      q('[data-demo-apply]').disabled = true;
      q('[data-demo-apply]').textContent = T('Recipe costs updated');
      setStep(3);
      track('demo_interaction', { step: 3, location: loc });
      if (innerWidth < 960) q('[data-demo-recipe]').scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    };

    const reset = () => {
      timers.forEach(clearTimeout); timers = [];
      paper.classList.remove('scanning');
      q('[data-demo-empty]').hidden = false;
      q('[data-demo-extract]').hidden = true;
      q('[data-demo-recipe]').hidden = true;
      q('[data-demo-apply]').disabled = false;
      q('[data-demo-apply]').textContent = T('Update recipe costs');
      runBtn.hidden = false;
      resetBtn.hidden = true;
      setStep(1);
      runBtn.focus();
    };

    runBtn.addEventListener('click', run);
    resetBtn.addEventListener('click', reset);
    q('[data-demo-apply]').addEventListener('click', apply);

    // Menu profitability lab
    const rows = q('[data-demo-menu-rows]');
    const impact = q('[data-demo-impact]');
    const renderMenu = (p) => {
      rows.innerHTML = MENU.map((it) => {
        const cost = it.other + it.lb * p;
        const fc = cost / it.price;
        const s = fc <= 0.28 ? ['good', T('Healthy')] : fc <= 0.32 ? ['watch', T('Watch')] : ['review', T('Review')];
        return `<tr><td><b>${it.n}</b>${it.lb ? '' : `<small>${T('No chicken')}</small>`}</td><td class="r">${m2(it.price)}</td><td class="r">${m2(cost)}</td><td class="r">${(fc * 100).toFixed(1)}%</td><td class="r">${((1 - fc) * 100).toFixed(1)}%</td><td class="r"><span class="badge-m ${s[0]}">${s[1]}</span></td></tr>`;
      }).join('');
      const delta = -MENU.reduce((s, it) => s + it.vol * it.lb * (p - BASE), 0);
      impact.textContent = Math.abs(delta) < 0.5 ? '$0' : money(delta);
      impact.className = delta < -0.5 ? 'neg' : delta > 0.5 ? 'pos' : '';
    };
    const id = `${loc}-chk`;
    let touchedMenu = false;
    window.mvBind({
      num: document.getElementById(`${id}-n`), range: document.getElementById(id), min: 0.5, max: 10,
      onChange: (v) => {
        renderMenu(v);
        if (!touchedMenu) { touchedMenu = true; setStep(4); track('demo_interaction', { step: 4, location: loc }); }
      },
    });
    renderMenu(2.35);
  });
})();

/* Menu margin calculator (demo page) */
(() => {
  const box = document.querySelector('[data-margin]');
  if (!box) return;
  const g = (id) => document.getElementById(id);
  const calc = () => {
    const c = parseFloat(g('m-cost').value), p = parseFloat(g('m-price').value), t = parseFloat(g('m-target').value);
    const okC = Number.isFinite(c) && c >= 0, okP = Number.isFinite(p) && p > 0, okT = Number.isFinite(t) && t > 0 && t <= 100;
    g('m-cost').setAttribute('aria-invalid', String(!okC));
    g('m-price').setAttribute('aria-invalid', String(!okP));
    g('m-target').setAttribute('aria-invalid', String(!okT));
    g('m-fc').textContent = okC && okP ? (100 * c / p).toFixed(1) + '%' : '—';
    g('m-gp').textContent = okC && okP ? (p - c < 0 ? '−$' : '$') + Math.abs(p - c).toFixed(2) : '—';
    g('m-gm').textContent = okC && okP ? (100 * (p - c) / p).toFixed(1) + '%' : '—';
    g('m-rec').textContent = okC && okT ? '$' + (100 * c / t).toFixed(2) : '—';
  };
  box.querySelectorAll('input').forEach((i) => i.addEventListener('input', calc));
  calc();
})();

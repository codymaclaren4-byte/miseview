/* Product tour: scales each recreated app screen to fit, and draws numbered callouts from the notes list
   (the <ol class="notes"> stays the real, translated, accessible text; callouts are decorative copies). */
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const stages = [...document.querySelectorAll('[data-tstage]')];
  if (!stages.length) return;
  document.documentElement.classList.add('co-ready');

  function layout(stage) {
    const shot = stage.querySelector('.shot');
    const inner = shot.querySelector('.shot-in');
    // Phones: drop the app's sidebar (as the app itself does on small screens) so the content reads larger.
    const compact = shot.clientWidth < 640;
    stage.classList.toggle('compact', compact);
    const W = compact ? 820 : 1040;
    inner.style.width = W + 'px';
    const scale = Math.min(1, shot.clientWidth / W);
    inner.style.transform = `scale(${scale})`;
    shot.style.height = Math.ceil(inner.offsetHeight * scale) + 'px';

    const wide = innerWidth >= 1100;
    stage.classList.toggle('wide', wide);
    let layer = stage.querySelector(':scope > .co-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'co-layer';
      layer.setAttribute('aria-hidden', 'true');
      stage.appendChild(layer);
    }
    layer.textContent = '';
    const shotBox = shot.getBoundingClientRect();
    const k = shotBox.width / shot.offsetWidth || 1;          // scroll-in scale (1 once settled)
    const at = (r) => ({ left: shot.offsetLeft + (r.left - shotBox.left) / k, top: shot.offsetTop + (r.top - shotBox.top) / k, width: r.width / k, height: r.height / k });
    const right = shot.offsetLeft + shot.offsetWidth;
    const svg = document.createElementNS(NS, 'svg');
    layer.appendChild(svg);
    const noteX = right + 40;
    let lastBottom = -Infinity;
    [...stage.querySelectorAll('.notes li')].forEach((li, i) => {
      const target = shot.querySelector(`[data-co="${li.dataset.for}"]`);
      if (!target) return;
      const r = at(target.getBoundingClientRect());
      const x = r.left + r.width + 30 > right ? right : r.left + r.width + 16;
      const y = r.top + r.height / 2;
      const dot = document.createElement('span');
      dot.className = 'co-dot';
      dot.textContent = i + 1;
      dot.style.cssText = `left:${x}px;top:${y}px;--i:${i}`;
      layer.appendChild(dot);
      if (!wide) return;
      // Note sits level with its dot unless that would overlap the note above.
      const note = document.createElement('p');
      note.className = 'co-note';
      note.innerHTML = `<span class="n">${String(i + 1).padStart(2, '0')}</span>${li.innerHTML}`;
      note.style.cssText = `left:${noteX}px;top:0;--i:${i}`;
      layer.appendChild(note);
      const h = note.offsetHeight;
      const ny = Math.max(y, lastBottom + 18 + h / 2);
      note.style.top = ny + 'px';
      lastBottom = ny + h / 2;
      const elbow = right + 14;
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('class', 'co-path');
      path.setAttribute('d', `M${x + 11} ${y} H${elbow} L${elbow + 12} ${ny} H${noteX - 8}`);
      path.style.setProperty('--i', i);
      svg.appendChild(path);
      path.style.setProperty('--len', Math.ceil(path.getTotalLength()) + 1);
    });
  }

  const all = () => stages.forEach(layout);
  let raf = 0;
  const queue = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(all); };
  if ('ResizeObserver' in window) new ResizeObserver(queue).observe(document.body); else addEventListener('resize', queue);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queue);
  addEventListener('load', queue);
  all();
})();

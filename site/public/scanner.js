(() => {
  const $ = (id) => document.getElementById(id);
  const fileIn = $('inv-file');
  if (!fileIn) return;

  const T = window.mvT || ((x, v) => (v ? x.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : x));
  const MAX_BYTES = 7 * 1024 * 1024;
  const MAX_SIDE = 2000;
  const STAGES = [T('Reading the invoice…'), T('Finding every line item…'), T('Reading pack sizes…'), T('Working out your price per unit…'), T('Checking the math…'), T('Almost there…')];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n, cur = 'USD') => (n == null ? '—' : n.toLocaleString('en-US', { style: 'currency', currency: /^[A-Z]{3}$/.test(cur) ? cur : 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const unitMoney = (n, cur) => (n == null ? '—' : n.toLocaleString('en-US', { style: 'currency', currency: /^[A-Z]{3}$/.test(cur) ? cur : 'USD', minimumFractionDigits: n < 0.1 ? 3 : 2, maximumFractionDigits: n < 0.1 ? 3 : 2 }));
  const num = (n) => (n == null ? '' : (+n.toFixed(3)).toLocaleString('en-US'));

  let file = null, previewUrl = null, last = null, busy = false;
  const book = new Map();

  const show = (id) => ['inv-empty', 'inv-working', 'inv-err', 'inv-result'].forEach((x) => { $(x).hidden = x !== id; });

  /* ---------- choosing a file ---------- */
  function pick(f) {
    if (!f) return;
    if (!(f.type.startsWith('image/') || f.type === 'application/pdf')) return fail(T('Please choose a photo or a PDF of your invoice.'));
    if (f.type === 'application/pdf' && f.size > MAX_BYTES) return fail(T('That PDF is larger than 7 MB. Try exporting a smaller copy or photographing the page.'));
    file = f;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    const isPdf = f.type === 'application/pdf';
    $('inv-img').hidden = isPdf;
    $('inv-pdf').hidden = !isPdf;
    if (isPdf) $('inv-pdfname').textContent = f.name;
    else { previewUrl = URL.createObjectURL(f); $('inv-img').src = previewUrl; }
    $('inv-preview').hidden = false;
    $('drop').hidden = true;
    $('inv-go').disabled = false;
    if (!$('inv-result').hidden || !$('inv-err').hidden) show('inv-empty');
  }
  function clearFile() {
    file = null;
    fileIn.value = '';
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    $('inv-preview').hidden = true;
    $('drop').hidden = false;
    $('inv-go').disabled = true;
  }
  fileIn.addEventListener('change', () => pick(fileIn.files[0]));
  $('inv-clear').addEventListener('click', clearFile);
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (ev) => pick(ev.dataTransfer.files[0]));

  /* ---------- preparing the upload ---------- */
  const toB64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  async function prepare(f) {
    if (f.type === 'application/pdf') return { mediaType: 'application/pdf', data: await toB64(f) };
    let bmp;
    try { bmp = await createImageBitmap(f); } catch {
      throw new Error(T('This photo format can’t be opened in your browser. Please use a JPEG or PNG, or set your camera to “Most compatible”.'));
    }
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
    return { mediaType: 'image/jpeg', data: await toB64(blob) };
  }

  /* ---------- scanning ---------- */
  function fail(msg) {
    $('inv-err').innerHTML = `<b>${esc(T('We couldn’t scan that one.'))}</b><p>${esc(T(msg))}</p>`;   // server messages are in the dictionary too
    show('inv-err');
  }
  async function scan() {
    if (!file || busy) return;
    busy = true;
    const track = window.mvTrack || (() => {});
    track('scan_invoice_start', { method: file.type === 'application/pdf' ? 'pdf' : 'photo' });
    $('inv-go').disabled = true;
    $('inv-go').textContent = T('Scanning…');
    $('inv-preview').classList.add('scanning');
    show('inv-working');
    let si = 0;
    $('inv-stage').textContent = STAGES[0];
    const tick = setInterval(() => { si = Math.min(si + 1, STAGES.length - 1); $('inv-stage').textContent = STAGES[si]; }, 5000);
    try {
      const payload = await prepare(file);
      const res = await fetch('/api/scan-invoice', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      if (!res.ok || !res.body) {
        let msg = T('Something went wrong. Please try again.');
        try { msg = (await res.json()).error || msg; } catch {}
        throw new Error(msg);
      }
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = '', out = null;
      for (;;) {
        const { value, done } = await reader.read();
        if (value) buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          if (msg.type === 'result') out = msg.result;
          if (msg.type === 'error') throw new Error(msg.error);
        }
        if (done) break;
      }
      if (!out) throw new Error(T('The scan was interrupted. Please try again.'));
      if (!out.is_invoice || !out.items.length) throw new Error(out.reason || T('This doesn’t look like a supplier invoice. Try a photo of the full invoice page.'));
      last = out;
      render(out);
      addToBook(out);
      track('scan_invoice_complete', { result: 'success' });
    } catch (e) {
      track('scan_invoice_complete', { result: 'error' });
      fail(e.message || T('Something went wrong. Please try again.'));
    } finally {
      clearInterval(tick);
      busy = false;
      $('inv-go').disabled = !file;
      $('inv-go').textContent = T('Scan invoice');
      $('inv-preview').classList.remove('scanning');
    }
  }
  $('inv-go').addEventListener('click', scan);

  /* ---------- results ---------- */
  const priceCell = (it, cur) => {
    if (it.kind !== 'product') return `<td class="price muted">—</td>`;
    if (it.cost_per_base_unit != null && it.base_unit) return `<td class="price"><b>${unitMoney(it.cost_per_base_unit, cur)}</b><span>/ ${esc(T(it.base_unit))}</span></td>`;
    if (it.unit_price != null) return `<td class="price"><b>${unitMoney(it.unit_price, cur)}</b><span>/ ${esc(it.quantity_unit ? T(it.quantity_unit) : T('unit'))}</span><em>${esc(T('Pack size unclear'))}</em></td>`;
    return `<td class="price muted">—</td>`;
  };
  function render(r) {
    const cur = r.currency;
    $('r-supplier').textContent = r.supplier || T('Supplier invoice');
    $('r-meta').textContent = [r.invoice_number && T('Invoice {n}', { n: r.invoice_number }), r.invoice_date].filter(Boolean).join(' · ') || T('Invoice details not printed');
    const products = r.items.filter((i) => i.kind === 'product');
    const flagged = r.items.filter((i) => i.math_ok === false || i.confidence === 'low');
    const checks = [`<span class="chip ok">✓ ${esc(T(products.length === 1 ? '1 item read' : '{n} items read', { n: products.length }))}</span>`];
    checks.push(`<span class="chip ok">✓ ${esc(T('{n} priced per unit', { n: products.filter((i) => i.cost_per_base_unit != null).length }))}</span>`);
    if (r.subtotal_ok === true) checks.push(`<span class="chip ok">✓ ${esc(T('Lines add up to the subtotal'))}</span>`);
    if (r.subtotal_ok === false) checks.push(`<span class="chip alert">${esc(T('Lines total {lines}, invoice says {subtotal}', { lines: money(r.line_sum, cur), subtotal: money(r.subtotal, cur) }))}</span>`);
    if (flagged.length) checks.push(`<span class="chip alert">${esc(T('{n} to review', { n: flagged.length }))}</span>`);
    $('r-checks').innerHTML = checks.join('');
    $('r-chip').textContent = flagged.length || r.subtotal_ok === false ? T('Check flags') : T('Extracted');
    $('r-chip').className = 'chip ' + (flagged.length || r.subtotal_ok === false ? 'alert' : 'ok');
    const order = [...products, ...r.items.filter((i) => i.kind !== 'product')];
    $('r-rows').innerHTML = order.map((it, i) => {
      const flag = it.math_ok === false ? `<i class="flag">${esc(T('Math doesn’t add up'))}</i>` : it.confidence === 'low' ? `<i class="flag">${esc(T('Low confidence'))}</i>` : '';
      return `<tr class="${it.kind}${flag ? ' review' : ''}" style="--i:${Math.min(i, 14)}"><td><b>${esc(it.ingredient || it.description)}</b><small>${esc(it.description)}${it.item_code ? ' · #' + esc(it.item_code) : ''}</small>${flag}</td><td>${esc(it.pack || '—')}</td><td>${it.quantity != null ? esc(num(it.quantity)) + ' ' + esc(it.quantity_unit ? T(it.quantity_unit) : '') : '—'}</td><td>${money(it.line_total, cur)}</td>${priceCell(it, cur)}</tr>`;
    }).join('');
    const tot = [];
    if (r.subtotal != null) tot.push(`<span>${esc(T('Subtotal'))} <b>${money(r.subtotal, cur)}</b></span>`);
    if (r.tax != null) tot.push(`<span>${esc(T('Tax'))} <b>${money(r.tax, cur)}</b></span>`);
    if (r.total != null) tot.push(`<span>${esc(T('Total'))} <b>${money(r.total, cur)}</b></span>`);
    $('r-totals').innerHTML = tot.join('');
    show('inv-result');
    $('inv-result').classList.remove('in'); void $('inv-result').offsetWidth; $('inv-result').classList.add('in');
    if (innerWidth < 900) $('inv-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- session price list ---------- */
  function addToBook(r) {
    r.items.filter((i) => i.kind === 'product' && i.cost_per_base_unit != null && i.base_unit).forEach((it) => {
      const key = (it.ingredient || it.description).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map((w) => w.length < 4 ? w : /(oes|ches|shes|xes)$/.test(w) ? w.slice(0, -2) : /[^s]s$/.test(w) ? w.slice(0, -1) : w).join(' ') + '|' + it.base_unit;
      const prev = book.get(key);
      book.set(key, { name: it.ingredient || it.description, unit: it.base_unit, supplier: r.supplier || '—', cur: r.currency, price: it.cost_per_base_unit, prev: prev ? prev.price : null });
    });
    const rows = [...book.values()].sort((a, b) => (b.prev != null) - (a.prev != null) || a.name.localeCompare(b.name));
    $('pb-count').textContent = T(rows.length === 1 ? '1 ingredient' : '{n} ingredients', { n: rows.length });
    $('pb-rows').innerHTML = rows.map((v) => {
      let ch = '<span class="muted">—</span>';
      if (v.prev != null && v.prev > 0) {
        const pct = (v.price - v.prev) / v.prev * 100;
        ch = Math.abs(pct) < 0.05 ? `<span class="chip">${esc(T('No change'))}</span>` : `<span class="chip ${pct > 0 ? 'alert' : 'ok'}">${pct > 0 ? '▲ +' : '▼ '}${pct.toFixed(1)}%</span>`;
      }
      return `<tr><td><b>${esc(v.name)}</b></td><td>${esc(v.supplier)}</td><td><b>${unitMoney(v.price, v.cur)}</b> / ${esc(T(v.unit))}</td><td>${v.prev != null ? unitMoney(v.prev, v.cur) + ' / ' + esc(T(v.unit)) : '<span class="muted">—</span>'}</td><td>${ch}</td></tr>`;
    }).join('');
    $('pricebook').hidden = false;
  }

  /* ---------- actions ---------- */
  $('r-again').addEventListener('click', () => { clearFile(); show('inv-empty'); fileIn.click(); });
  $('r-csv').addEventListener('click', () => {
    if (!last) return;
    const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = ['Supplier', 'Invoice', 'Date', 'Type', 'Ingredient', 'Description', 'Item code', 'Pack', 'Quantity', 'Billed unit', 'Unit price', 'Line total', 'Price per base unit', 'Base unit', 'Needs review'];
    const lines = last.items.map((i) => [last.supplier, last.invoice_number, last.invoice_date, i.kind, i.ingredient, i.description, i.item_code, i.pack, i.quantity, i.quantity_unit, i.unit_price, i.line_total, i.cost_per_base_unit, i.base_unit, i.math_ok === false || i.confidence === 'low' ? 'yes' : ''].map(cell).join(','));
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `invoice-${(last.invoice_number || 'scan').replace(/[^\w-]+/g, '')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
})();

// Builds site/public/demo.html (run: node site/tools/demo-build.mjs site app, then node tools/i18n.mjs build in site/): one pinned, live recreation of the MiseView dashboard (sample data) that changes page as
// the visitor scrolls through five chapters. Header/footer come from product.html. Run: node demo-build.mjs <site> <app>
import { readFileSync, writeFileSync } from 'node:fs';
const [siteDir, appDir] = process.argv.slice(2);
const pub = `${siteDir}/public`;
const icons = Object.fromEntries([...readFileSync(`${appDir}/src/components/NavIcon.tsx`, 'utf8').matchAll(/'(\/[a-z]*)': '([^']+)'/g)].map((m) => [m[1], m[2]]));
const NAV = [['/', 'Overview'], ['/invoices', 'Invoices'], ['/spending', 'Spending'], ['/credits', 'Credits'], ['/ingredients', 'Ingredients'], ['/recipes', 'Recipes'], ['/menu', 'Menu'], ['/equipment', 'Equipment'], ['/sales', 'Sales'], ['/events', 'Events'], ['/pnl', 'Weekly P&amp;L'], ['/advisor', 'Advisor']];
const WS = [['/setup', 'Setup assistant'], ['/locations', 'Locations'], ['/team', 'Team'], ['/billing', 'Billing'], ['/account', 'Account &amp; data']];
const item = ([h, l]) => `<span class="a-item${h === '/advisor' ? ' adv' : ''}" data-nav="${h}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[h]}"/></svg>${l}</span>`;
const side = `<div class="a-side"><img class="a-brand" src="/logo-wordmark.png" width="1079" height="169" alt="">
<div class="a-org"><b>Harbor Street Kitchen</b><span>Owner</span></div>
<div class="a-nav"><i class="a-ind"></i>${NAV.map(item).join('')}<p class="a-group">Workspace</p>${WS.map(item).join('')}</div></div>`;
// a number that counts through a sequence when its page plays: seq = "value@ms,value@ms" (first value shown at start)
const n = (final, seq, fmt) => `<span class="cnt" data-seq="${seq}" data-fmt="${fmt}">${final}</span>`;
const d = (s) => ` style="--d:${s}s"`;

// ---------- 01 Invoice: the paper is read line by line ----------
const lines = [
  ['Chicken breast, boneless', '4/10 lb case', '3 cs', '$94.00', '$282.00', '$2.35 / lb', 'chicken'],
  ['Butter, unsalted', '36/1 lb case', '1 cs', '$118.80', '$118.80', '$3.30 / lb', ''],
  ['Yellow onions', '50 lb bag', '2 bag', '$32.50', '$65.00', '$0.65 / lb', 'unit'],
  ['Romaine hearts', '48 ct case', '1 cs', '$42.00', '$42.00', '$0.88 / each', ''],
  ['Heavy cream', '12/1 qt case', '1 cs', '$54.60', '$54.60', '$4.55 / qt', ''],
  ['Fryer oil', '35 lb jug', '2 jug', '$41.50', '$83.00', '$1.19 / lb', ''],
];
const rowAt = (i) => (0.55 + i * 0.22).toFixed(2);
const inv = `<div class="a-page">
<div class="a-head row"><div><p class="a-eyebrow">Invoice · needs review</p><p class="a-h3">Harbor Produce Co</p><p class="a-sub">#48213 · Dec 14, 2026 · Main kitchen</p></div><div class="a-btns"><span class="a-btn ghost">Edit</span><span class="a-btn pulse"${d(2.5)} data-co="approve">Approve</span></div></div>
<div class="a-inv">
  <div class="a-paper slide-in"${d(0)}><i class="beam"></i><b>HARBOR PRODUCE CO</b><small>INVOICE 48213 · 12/14/2026</small>
    ${lines.map((l, i) => `<p class="pl"${d(rowAt(i) - 0.1)}><span>${l[0].toUpperCase()}</span><span>${l[4]}</span></p>`).join('')}
    <p class="tot"><span>TOTAL</span><span>$645.40</span></p></div>
  <div class="a-col">
    <p class="a-notice ok pop"${d(2.0)} data-co="check">✓ Every line checks out, and the lines add up to the invoice total ($645.40).</p>
    <div class="a-table-wrap"><table class="a-table"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Total</th><th class="num">Unit cost</th></tr></thead><tbody>
    ${lines.map((l, i) => `<tr class="rise"${d(rowAt(i))}><td><b>${l[0]}</b><small>${l[1]}</small>${l[6] === 'chicken' ? `<span class="a-badge warn pop"${d(2.2)} data-co="chicken">↑ 10.8% vs. last price $2.12</span>` : ''}</td><td class="num">${l[2]}</td><td class="num">${l[3]}</td><td class="num">${l[4]}</td><td class="num uc glow"${d(+rowAt(i) + 0.25)}${l[6] === 'unit' ? ' data-co="unit"' : ''}>${l[5]}</td></tr>`).join('')}
    </tbody></table></div>
  </div>
</div></div>`;

// ---------- 02 Menu: a new chicken price arrives and three dishes re-cost live ----------
const T = 1300;   // ms when the new price lands
const menu = [
  ['Chicken sandwich', '$13.25', n('$3.21', `3.10@0,3.21@${T}`, 'money2'), n('$10.04', `10.15@0,10.04@${T}`, 'money2'), n('24.2%', `23.4@0,24.2@${T}`, 'pct1'), 'ok', '', true],
  ['Chicken tenders', '$12.00', n('$3.86', `3.75@0,3.86@${T}`, 'money2'), n('$8.14', `8.25@0,8.14@${T}`, 'money2'), n('32.2%', `31.2@0,32.2@${T}`, 'pct1'), 'warn', 'tenders', true],
  ['Grilled chicken salad', '$14.50', n('$4.12', `4.00@0,4.12@${T}`, 'money2'), n('$10.38', `10.50@0,10.38@${T}`, 'money2'), n('28.4%', `27.6@0,28.4@${T}`, 'pct1'), 'warn cross', '', true],
  ['Fish &amp; chips', '$18.50', '$5.05', '$13.45', '27.3%', 'ok', '', false],
  ['Steak frites', '$29.00', '$10.15', '$18.85', '35.0%', 'bad', 'steak', false],
  ['Butternut squash soup', '$8.00', '$1.46', '$6.54', '18.3%', 'ok', '', false],
];
const men = `<div class="a-page">
<div class="a-toast drop"${d(0.35)}><span class="dot"></span><span><b>Harbor Produce</b> invoice approved · Chicken breast <s>$2.12</s> → <b>$2.35</b> / lb</span></div>
<div class="a-head"><p class="a-eyebrow">Kitchen</p><p class="a-h3">Menu</p><p class="a-sub"><span data-co="plate">Plate cost from each item’s parts at today’s ingredient prices, including attached marinades and breading.</span></p></div>
<dl class="a-kpis"><div><dt>Items on the menu</dt><dd>24</dd></div><div><dt>Fully costed</dt><dd>24<small>of 24</small></dd></div><div><dt>Average food cost</dt><dd>${n('27.6%', `27.3@0,27.6@${T}`, 'pct1')}</dd></div><div><dt>Target</dt><dd>28.0%</dd></div></dl>
<div class="a-table-wrap"><table class="a-table"><thead><tr><th>Item</th><th class="num">Price</th><th class="num">Plate cost</th><th class="num">Margin</th><th class="num">Food cost</th></tr></thead><tbody>
${menu.map((m) => `<tr${m[7] ? ` class="rflash"${d(T / 1000)}` : ''}><td><b>${m[0]}</b></td><td class="num">${m[1]}</td><td class="num">${m[2]}</td><td class="num">${m[3]}</td><td class="num"><span class="a-pct ${m[5]}"${m[6] ? ` data-co="${m[6]}"` : ''}>${m[4]}</span></td></tr>`).join('')}
</tbody></table></div></div>`;

// ---------- 03 Overview / recap: the week assembles itself ----------
const weeks = [['Oct 26', 27.2], ['Nov 2', 28.4], ['Nov 9', 27.9], ['Nov 16', 26.8], ['Nov 23', 27.5], ['Nov 30', 28.1], ['Dec 7', 27.6], ['Dec 14', 29.1]];
const lo = 24, hi = 30, hh = (v) => ((v - lo) / (hi - lo) * 100).toFixed(1);
const ov = `<div class="a-page">
<div class="a-head"><p class="a-eyebrow">Overview</p><p class="a-h3">Harbor Street Kitchen</p></div>
<div class="a-card recap"><p class="a-eyebrow">Last week · Dec 14–20</p>
  <p class="a-big pop"${d(0.15)} data-co="headline">Food cost was <b class="warn-t">${n('29.1%', '0@0,29.1@200', 'pct1')}</b>, 1.1 points over your 28% target.</p>
  <p class="a-sub pop"${d(0.35)}>Food sales were $38,420 and food purchases $11,180: $422 more than your target would allow.</p>
  <div class="a-stack">
    <div><p class="a-label">Food cost, last 8 weeks</p><div class="a-bars"><i class="tgt" style="bottom:${hh(28)}%;--d:.5s"><em>28% target</em></i>${weeks.map(([dt, v], i) => `<span class="bar${i === 7 ? ' last' : ''}" style="--h:${hh(v)}%;--d:${(0.45 + i * 0.08).toFixed(2)}s"${i === 7 ? ' data-co="chart"' : ''}>${i === 7 ? `<b>${v}%</b>` : ''}<em>${dt}</em></span>`).join('')}</div></div>
    <div><p class="a-label">Where the money went</p><ul class="a-movers"><li class="rise"${d(1.2)}><span>Chicken breast</span><b class="bad-t">${n('+$312', '0@1200,312@1200', 'plus')}</b></li><li class="rise"${d(1.35)}><span>Butter</span><b class="bad-t" data-co="movers">${n('+$96', '0@1350,96@1350', 'plus')}</b></li><li class="rise"${d(1.5)}><span>Romaine hearts</span><b class="ok-t">${n('−$54', '0@1500,-54@1500', 'plus')}</b></li></ul></div>
  </div>
</div></div>`;

// ---------- 04 Credits: a check runs, problems drop in, the total climbs ----------
const cl = [
  ['Possible double charge', 'Invoice #7781 appears twice', '$50.00', 'dup'],
  ['Line doesn’t add up', 'Butter: charged $68.00, should be $62.00', '$6.00', ''],
  ['Invoice total doesn’t add up', 'Total $412.40, but it adds up to $407.40', '$5.00', ''],
  ['Price went up quietly', 'Heavy cream: $51.00 → $54.60 per case', '$3.60', ''],
];
const dropAt = [1.5, 1.9, 2.3, 2.7];
const cr = `<div class="a-page">
<div class="a-head"><p class="a-eyebrow">Supplier credits</p><p class="a-h3">Money your suppliers owe you</p></div>
<dl class="a-kpis three"><div><dt>Recovered</dt><dd>$412.80<small>this year</small></dd></div><div><dt>Waiting on suppliers</dt><dd>$24.00<small>2 requests</small></dd></div><div data-co="found"><dt>Worth checking</dt><dd>${n('$64.60', '0@0,50@1500,56@1900,61@2300,64.6@2700', 'money2')}<small>4 found in the last 90 days</small></dd></div></dl>
<div class="a-card"><div class="a-checking"><span>Checking 38 approved invoices from the last 90 days</span><i class="a-prog"><b></b></i></div>
<p class="a-label">Bayside Dairy &amp; Dry Goods</p><ul class="a-claims">${cl.map((c, i) => `<li class="drop"${d(dropAt[i])}><span class="a-check">✓</span><span><span class="a-badge warn">${c[0]}</span> <b>${c[1]}</b></span><b class="amt"${c[3] ? ' data-co="dup"' : ''}>${c[2]}</b></li>`).join('')}</ul>
<div class="a-btns"><span class="a-btn pulse"${d(3.1)} data-co="write">Write the credit request (4)</span></div></div></div>`;

// ---------- 05 Advisor: a question, a moment of thought, an answer ----------
const adv = `<div class="a-page">
<div class="a-head"><p class="a-eyebrow">Advisor</p><p class="a-h3">Ask about your numbers</p></div>
<div class="a-chat">
  <p class="bub you pop"${d(0.2)}>Why was food cost high last week?</p>
  <div class="bub-wrap"><span class="typing"${d(0.7)}><i></i><i></i><i></i></span>
  <div class="bub ai pop"${d(1.75)} data-co="answer"><p class="pop"${d(1.8)}>Food cost was <b>29.1%</b>, 1.1 points over your 28% target, or about <b>$422</b>.</p><p class="pop"${d(2.15)}>Most of it is chicken: you paid <b>$2.35/lb</b> on Monday’s Harbor Produce invoice, up from $2.12. Chicken tenders are now at 32.2%.</p><p class="pop"${d(2.5)} data-co="idea">Raising tenders from $12.00 to <b>$12.50</b> would bring them to 30.9%.</p><p class="src pop"${d(2.8)}>From: invoices Dec 14–20 · sales Dec 14–20 · menu costs</p></div></div>
  <div class="a-ask"><span>Ask a question…</span><span class="a-btn">Ask</span></div>
</div></div>`;

const PAGES = [
  { id: 't-invoices', n: '01', kicker: 'Invoices', h: 'Snap it. MiseView reads it.', p: 'Photo or PDF in. Every line, pack size and price out, checked before anything counts.', url: '/invoices/48213', nav: '/invoices', body: inv, intro: 2900, notes: [
    ['approve', 'You stay in control.', 'Nothing counts toward your costs until you approve it.'],
    ['check', 'The math is checked for you.', 'Quantity × price on every line, and the lines against the total.'],
    ['chicken', 'Price jumps stand out.', 'Chicken is up 10.8% since the last invoice.'],
    ['unit', 'Price per pound, worked out.', 'Calculated from the pack size, never guessed by AI.']] },
  { id: 't-menu', n: '02', kicker: 'Menu costs', h: 'Every plate, re-costed automatically.', p: 'When an ingredient’s price changes, every dish that uses it updates.', url: '/menu', nav: '/menu', body: men, intro: 2500, notes: [
    ['plate', 'Every part is counted.', 'Marinades, breading, even the fryer oil each order uses.'],
    ['tenders', 'Updated the moment chicken went up.', 'Tenders moved from 31.2% to 32.2% food cost.'],
    ['steak', 'Red means act.', 'More than 5 points over your target: re-price or re-portion.']] },
  { id: 't-recap', n: '03', kicker: 'Weekly recap', h: 'Monday morning, you already know.', p: 'Last week’s food cost and where the money went, on your dashboard and in your inbox.', url: '/', nav: '/', body: ov, intro: 2100, notes: [
    ['headline', 'One sentence tells you how the week went.', 'The same recap is emailed every Monday.'],
    ['chart', 'Real numbers, never guesses.', 'Built only from approved invoices and your sales.'],
    ['movers', 'Where the money went.', 'The ingredients that moved your costs, in dollars.']] },
  { id: 't-credits', n: '04', kicker: 'Supplier credits', h: 'Get back what suppliers overcharged.', p: 'MiseView spots billing mistakes on your invoices and writes the credit request for you.', url: '/credits', nav: '/credits', body: cr, intro: 3400, notes: [
    ['found', 'Money you’d never have noticed.', 'Every approved invoice is checked for billing mistakes.'],
    ['dup', 'Charged twice? Caught.', 'Along with lines and totals that don’t add up, and quiet price rises.'],
    ['write', 'The email is written for you.', 'You send it from your own inbox. MiseView watches for the credit.']] },
  { id: 't-advisor', n: '05', kicker: 'Advisor', h: 'Ask anything about your numbers.', p: 'Plain questions, straight answers, based on your own invoices, sales and recipes.', url: '/advisor', nav: '/advisor', body: adv, intro: 3100, notes: [
    ['answer', 'Answers come from your data.', 'It reads your numbers and can’t change anything.'],
    ['idea', 'Ideas you can act on today.', 'Like what a small price change would do.']] },
];

const steps = PAGES.map((p, i) => `
    <article class="step${i === 0 ? ' on' : ''}" id="${p.id}" data-step="${i}" aria-labelledby="${p.id}-h">
      <p class="ch-kicker"><span class="ch-n">${p.n}</span>${p.kicker}</p><h2 id="${p.id}-h" class="ch-title">${p.h}</h2><p class="ch-lede">${p.p}</p>
      <ol class="notes">${p.notes.map(([k, b, t]) => `<li data-for="${k}"><b>${b}</b> ${t}</li>`).join('')}</ol>
    </article>`).join('');
const device = `<div class="device" role="img" aria-label="Dashboard demo">
  <div class="dev-in" translate="no" dir="ltr" lang="en">
    <div class="a-bar"><span class="a-dots"><i></i><i></i><i></i></span><span class="a-url">${PAGES.map((p, i) => `<span class="u${i === 0 ? ' on' : ''}">app.miseview.com${p.url}</span>`).join('')}</span></div>
    <div class="a-shell">${side}<div class="a-main">${PAGES.map((p, i) => `<div class="pg${i === 0 ? ' on' : ''}" data-page="${i}" data-nav="${p.nav}" data-intro="${p.intro}">${p.body}</div>`).join('')}</div></div>
  </div>
  <div class="focus" aria-hidden="true"><i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i><span class="chip"></span></div>
</div>`;

const main = `<main id="main" class="tour">
<section class="tour-hero"><div class="container">
  <p class="kicker reveal">Dashboard demo</p>
  <h1 class="tour-h1 reveal">This is MiseView.</h1>
  <p class="tour-lede reveal">One sample restaurant, one week of invoices, and the screens you’ll use every day. Scroll down: we’ll point out the good parts.</p>
  <nav class="tour-toc reveal" aria-label="Tour chapters"><a href="#t-invoices">Invoices</a><a href="#t-menu">Menu costs</a><a href="#t-recap">Weekly recap</a><a href="#t-credits">Supplier credits</a><a href="#t-advisor">Advisor</a></nav>
  <p class="tour-tag reveal"><span class="tag-illustrative">Sample restaurant</span> Invoices, suppliers and numbers are fictional.</p>
  <span class="scroll-cue" aria-hidden="true"><i></i></span>
</div></section>
<section class="dstory" data-story aria-label="Dashboard demo">
  <div class="container dstory-grid">
    <div class="steps">${steps}
    </div>
    <div class="device-col">${device}</div>
  </div>
</section>
<section class="tour-end"><div class="container reveal">
  <h2 class="tour-h2">Ready to see your own numbers?</h2>
  <p class="tour-lede">Start with a 14-day free trial and see your own invoices, recipes and menu in MiseView.</p>
  <div class="tour-cta"><a class="btn" href="/signup">Get started</a><a class="btn btn-ghost" href="/pricing">See pricing</a></div>
  <p class="tour-fine">Screens recreated from the MiseView app with a sample restaurant. Invoices, suppliers and figures are fictional.</p>
</div></section>
</main>`;

let page = readFileSync(`${pub}/product.html`, 'utf8');
const title = 'Dashboard Demo: See MiseView With a Sample Restaurant | MiseView';
const desc = 'See the MiseView dashboard: invoice scanning, automatic menu costing, the weekly recap, supplier credits and the advisor, shown with a sample restaurant.';
page = page.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
  .replace(/(name="description" content=")[^"]*/, `$1${desc}`).replace(/(property="og:description" content=")[^"]*/, `$1${desc}`).replace(/(name="twitter:description" content=")[^"]*/, `$1${desc}`)
  .replace(/(property="og:title" content=")[^"]*/, `$1${title}`).replace(/(name="twitter:title" content=")[^"]*/, `$1${title}`)
  .replaceAll('miseview.com/product"', 'miseview.com/demo"').replaceAll(/(miseview\.com\/[a-z]{2}\/)product"/g, '$1demo"')
  .replace(' aria-current="page"', '').replaceAll(/href="(\/[a-z]{2})?\/product" hreflang/g, 'href="$1/demo" hreflang')
  .replace('<link rel="stylesheet" href="/style.css">', '<link rel="stylesheet" href="/style.css">\n<link rel="stylesheet" href="/dash.css">')
  .replace(/<main id="main">[\s\S]*<\/main>/, main)
  .replace('</body>', '<script src="/dash.js" defer></script>\n</body>');
writeFileSync(`${pub}/demo.html`, page);
console.log('demo.html', page.length);

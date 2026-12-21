# MiseView website translation guide

MiseView is software for **restaurant owners and managers in the United States**: they photograph supplier invoices,
MiseView reads every line, works out the price per pound/gallon/each, keeps recipe and menu costs current, and shows
food cost and margins. Readers are busy owners, chefs and managers, often not native English speakers. Write the way a
good professional translator would write the original for them: clear, plain, confident, never stiff or literal.

## Files
- `source.json`: every piece of English text, once: `{ id, text, pages, script? }`. `script: true` means the text is
  shown by JavaScript (buttons that change, calculator results, error messages).
- `<lang>.json` (es, fr, zh): `{ "<id>": { "en": "<the exact English text>", "t": "<translation>" } }` for **every**
  id in source.json. Copy `en` exactly from source.json.
- Check your work: `node tools/i18n.mjs check <lang>` (run from the `site` folder). It must report no problems.

## Hard rules (the checker enforces most of them; all of them matter)
1. **Never change meaning.** Don't add, drop or soften anything: prices, limits, guarantees, "illustrative", "not
   customer results", "not built yet", "a card is required", "no refunds", "estimates", "not financial advice". If the
   English hedges, the translation hedges exactly as much.
2. **Markers stay.** `<1>…</1>` is bold/a link/a styled span; `<2/>` is a line break. Keep every marker, properly
   nested, around the words that correspond. You may move them if word order requires.
3. **Placeholders stay.** `{n}`, `{total}`, `{price}` etc. are filled in by the page; keep each exactly once, untranslated.
4. **Numbers stay exactly as written**, US style: `$1,948`, `$2.35/lb`, `28.4%`, `1,100`. Same digits, same commas and
   decimal points (no `1 948 $`, no `28,4 %`). These are US dollar prices for US restaurants. Don't convert units.
   Dates: translate month names and order naturally (es `24 nov 2026`, fr `24 nov. 2026`, zh `2026年11月24日`) with
   the same numbers.
5. **Keep as-is, untranslated:** MiseView, Square, Toast, Stripe, Google, Apple, QuickBooks, Xero, Netlify, Supabase,
   Anthropic, Postmark, Unsplash; email addresses; URLs; invoice codes and pack sizes as printed on an invoice
   (`CHKN BRST BNLS 4/10LB`, `4/12 CT`, `50 LB`); sample supplier names (`Harbor Foodservice`, `Green Valley Produce`,
   `Northside Dairy`, `Coastal Bakery`, `Valley Provisions`, `Harbor Street Kitchen`, `Harborview Bistro`); `POS`, `PDF`,
   `CSV`, `ZIP`, `JPEG`, `PNG`, `WebP`, `P&L` may stay as acronyms (add the local term where it helps, see glossary).
6. **Length.** Keep buttons, menu items, table headers and headings short, close to the English length. The two hero
   lines ("Know your costs." / "Keep your profits.") must each stay short (about 20 characters or fewer).
7. **Accessibility text** (screen-reader labels like "Open menu", "Primary") is translated naturally.
8. Special cases:
   - `Language: English` is the label of the language menu on each page. Translate it as the label in *your* language
     naming *your* language: es `Idioma: español`, fr `Langue : français`, zh `语言：中文`.
   - `Terms` / `Privacy` link text: translate normally (the page adds "(in English)" automatically; don't add it).
   - Short unit strings from scripts: see the glossary (`lb`, `oz`, `gal`, `ea`, …).
   - `MiseView · New contact message` style strings are not in the list (email subjects stay English).

9. **Intentionally identical.** If the right translation is spelled exactly like the English (es/fr `Total`, fr `Menu`), keep it identical and add `"same": true` to that entry. Never alter a word (extra colon, invisible space) just to make it differ.

## Language specifics
- **Spanish (es):** neutral Latin American Spanish as used in the US. Address the reader as **usted**. `costo` (not
  coste), `computadora`, `celular`, `correo electrónico`. Use ¿…? and ¡…! where English has a question/exclamation.
- **French (fr):** international French. Address the reader as **vous**. French typography: a non-breaking space
  (U+00A0) before `:` and inside « », and a narrow non-breaking space (U+202F) before `?`, `!` and `;`. Use the
  restaurant trade's words (see glossary: *coût matière*, *fiche technique*, *carte*).
- **Chinese (zh):** Simplified Chinese (zh-Hans), mainland standard written for Chinese-speaking restaurant owners in
  the US. Address the reader as **您** where a pronoun is needed (often none is). Full-width punctuation `，。？！：；（）`
  in Chinese text; no spaces between Chinese characters; a space is fine around Latin words/numbers only if it reads
  better (be consistent: no spaces, e.g. `每月$179`). Keep `$` amounts as written.

### More languages (added 2026-12-20)
The glossary table covers es/fr/zh. For the languages below, decide your equivalent for every glossary row **before**
translating, write it down, and use it consistently; list your choices in your report so a reviewer can check them.
Readers are restaurant owners in the US unless said otherwise. Keep US-style numbers and $ amounts exactly as written
(rule 4), even where local style differs (no `1.948 # MiseView website translation guide

MiseView is software for **restaurant owners and managers in the United States**: they photograph supplier invoices,
MiseView reads every line, works out the price per pound/gallon/each, keeps recipe and menu costs current, and shows
food cost and margins. Readers are busy owners, chefs and managers, often not native English speakers. Write the way a
good professional translator would write the original for them: clear, plain, confident, never stiff or literal.

## Files
- `source.json`: every piece of English text, once: `{ id, text, pages, script? }`. `script: true` means the text is
  shown by JavaScript (buttons that change, calculator results, error messages).
- `<lang>.json` (es, fr, zh): `{ "<id>": { "en": "<the exact English text>", "t": "<translation>" } }` for **every**
  id in source.json. Copy `en` exactly from source.json.
- Check your work: `node tools/i18n.mjs check <lang>` (run from the `site` folder). It must report no problems.

## Hard rules (the checker enforces most of them; all of them matter)
1. **Never change meaning.** Don't add, drop or soften anything: prices, limits, guarantees, "illustrative", "not
   customer results", "not built yet", "a card is required", "no refunds", "estimates", "not financial advice". If the
   English hedges, the translation hedges exactly as much.
2. **Markers stay.** `<1>…</1>` is bold/a link/a styled span; `<2/>` is a line break. Keep every marker, properly
   nested, around the words that correspond. You may move them if word order requires.
3. **Placeholders stay.** `{n}`, `{total}`, `{price}` etc. are filled in by the page; keep each exactly once, untranslated.
4. **Numbers stay exactly as written**, US style: `$1,948`, `$2.35/lb`, `28.4%`, `1,100`. Same digits, same commas and
   decimal points (no `1 948 $`, no `28,4 %`). These are US dollar prices for US restaurants. Don't convert units.
   Dates: translate month names and order naturally (es `24 nov 2026`, fr `24 nov. 2026`, zh `2026年11月24日`) with
   the same numbers.
5. **Keep as-is, untranslated:** MiseView, Square, Toast, Stripe, Google, Apple, QuickBooks, Xero, Netlify, Supabase,
   Anthropic, Postmark, Unsplash; email addresses; URLs; invoice codes and pack sizes as printed on an invoice
   (`CHKN BRST BNLS 4/10LB`, `4/12 CT`, `50 LB`); sample supplier names (`Harbor Foodservice`, `Green Valley Produce`,
   `Northside Dairy`, `Coastal Bakery`, `Valley Provisions`, `Harbor Street Kitchen`, `Harborview Bistro`); `POS`, `PDF`,
   `CSV`, `ZIP`, `JPEG`, `PNG`, `WebP`, `P&L` may stay as acronyms (add the local term where it helps, see glossary).
6. **Length.** Keep buttons, menu items, table headers and headings short, close to the English length. The two hero
   lines ("Know your costs." / "Keep your profits.") must each stay short (about 20 characters or fewer).
7. **Accessibility text** (screen-reader labels like "Open menu", "Primary") is translated naturally.
8. Special cases:
   - `Language: English` is the label of the language menu on each page. Translate it as the label in *your* language
     naming *your* language: es `Idioma: español`, fr `Langue : français`, zh `语言：中文`.
   - `Terms` / `Privacy` link text: translate normally (the page adds "(in English)" automatically; don't add it).
   - Short unit strings from scripts: see the glossary (`lb`, `oz`, `gal`, `ea`, …).
   - `MiseView · New contact message` style strings are not in the list (email subjects stay English).

9. **Intentionally identical.** If the right translation is spelled exactly like the English (es/fr `Total`, fr `Menu`), keep it identical and add `"same": true` to that entry. Never alter a word (extra colon, invisible space) just to make it differ.

## Language specifics
- **Spanish (es):** neutral Latin American Spanish as used in the US. Address the reader as **usted**. `costo` (not
  coste), `computadora`, `celular`, `correo electrónico`. Use ¿…? and ¡…! where English has a question/exclamation.
- **French (fr):** international French. Address the reader as **vous**. French typography: a non-breaking space
  (U+00A0) before `:` and inside « », and a narrow non-breaking space (U+202F) before `?`, `!` and `;`. Use the
  restaurant trade's words (see glossary: *coût matière*, *fiche technique*, *carte*).
- **Chinese (zh):** Simplified Chinese (zh-Hans), mainland standard written for Chinese-speaking restaurant owners in
  the US. Address the reader as **您** where a pronoun is needed (often none is). Full-width punctuation `，。？！：；（）`
  in Chinese text; no spaces between Chinese characters; a space is fine around Latin words/numbers only if it reads
  better (be consistent: no spaces, e.g. `每月$179`). Keep `$` amounts as written.
, no `28,4 %`).
- **German (de):** address as **Sie**. Standard German; restaurant trade terms (Wareneinsatz for food cost,
  Wareneinsatzquote for food cost %, Rezeptur/Kalkulation, Speisekarte, Lieferant, Lieferantenrechnung, Standort).
  German quotes „…“. Keep compound nouns readable; buttons short.
- **Italian (it):** address the reader as **tu** (friendly-professional, standard in Italian software:
  "Inizia gratis", "Carica la fattura"), consistently. Italian kitchens say "food cost" (il food cost, food cost %),
  so use it; menu = menù, fornitore, fattura del fornitore, locale/sede (pick one for "location").
- **Portuguese (pt, Brazilian):** **você**; Brazilian vocabulary: custo de alimentos (CMV is also understood), cardápio
  (not ementa), fornecedor, nota fiscal do fornecedor / fatura (for a supplier bill in the US use "fatura"), unidade.
- **Russian (ru):** formal **Вы** (capital only in direct personal address is not needed; use "вы" lowercase in UI
  text). Food cost = себестоимость продуктов / фудкост (pick one and keep it); menu = меню; supplier = поставщик;
  invoice = счёт / накладная (use "счёт поставщика" consistently). Russian quotes «…». Use ё where standard.
- **Hindi (hi):** standard Hindi in Devanagari, written for Indian-American restaurant owners: natural, not
  Sanskritised; well-known English business words may stay in Devanagari transliteration where that is what owners
  actually say (इनवॉइस, मेन्यू, फ़ूड कॉस्ट) — be consistent. Address as **आप**. Danda (।) ends sentences.
- **Vietnamese (vi):** address as **bạn** (friendly-professional, standard for software); full diacritics always.
  Food cost = chi phí nguyên liệu; invoice = hóa đơn; supplier = nhà cung cấp; menu = thực đơn.
- **Thai (th):** polite, neutral register without ending particles in UI text; no spaces between words except
  where Thai normally uses a space (between phrases/sentences). Food cost = ต้นทุนวัตถุดิบ; invoice = ใบแจ้งหนี้;
  supplier = ซัพพลายเออร์ or ผู้จำหน่าย (pick one); menu = เมนู.
- **Japanese (ja):** です/ます style; no spaces between words; full-width 。、「」; use katakana loanwords that
  restaurant owners use (メニュー, レシピ) and standard terms (原価, 原価率 for food cost %, 仕入先, 請求書).
- **Swahili (sw):** standard Kiswahili (Tanzania/Kenya), for East African restaurant owners in the US; plain and
  friendly. Common business loanwords are fine where natural (invoisi or ankara — pick one; menyu).

## Glossary (use these consistently)
| English | Spanish | French | Chinese |
|---|---|---|---|
| food cost (the money) | costo de alimentos | coût matière | 食材成本 |
| food cost % | % de costo de alimentos | ratio coût matière (%) / coût matière (%) | 食材成本率 |
| plate cost | costo por plato | coût par assiette | 每份成本 |
| margin (%) | margen | marge | 毛利率 |
| gross profit ($) | ganancia bruta | marge brute | 毛利 |
| left after food cost | lo que queda después del costo de alimentos | ce qui reste après le coût matière | 扣除食材成本后剩余 |
| kept (after food cost) | lo que se queda | ce que vous gardez | 留存 |
| supplier invoice | factura de proveedor | facture fournisseur | 供应商发票 |
| invoice | factura | facture | 发票 |
| supplier / vendor | proveedor | fournisseur | 供应商 |
| ingredient | ingrediente | ingrédient | 食材 |
| recipe | receta | recette (fiche technique when it means a costed recipe card) | 配方 |
| menu | menú | carte | 菜单 |
| menu item / dish | plato | plat | 菜品 |
| location (a restaurant site) | local | établissement | 门店 |
| per location | por local | par établissement | 每家门店 |
| free trial | prueba gratuita | essai gratuit | 免费试用 |
| subscription / plan | suscripción / plan | abonnement / formule | 订阅 / 套餐 |
| billing | facturación | facturation | 账单 |
| weekly P&L | estado de resultados semanal (P&L) | compte de résultat hebdomadaire | 每周损益表 |
| POS | sistema POS (punto de venta) | logiciel de caisse (POS) | 收银系统（POS） |
| price per unit / per base unit | precio por unidad | prix unitaire | 单价 |
| price per pound | precio por libra | prix à la livre | 每磅价格 |
| pack size | presentación / tamaño del paquete | conditionnement | 包装规格 |
| line item / line | línea / partida | ligne | 明细行 |
| scan / scanner (invoice) | escanear / escáner de facturas | scanner / scanner de factures | 扫描 / 发票扫描工具 |
| upload | subir | importer | 上传 |
| approve / review | aprobar / revisar | valider / vérifier | 审核通过 / 核对 |
| price increase / alert | aumento de precio / alerta | hausse de prix / alerte | 涨价 / 提醒 |
| weekly recap | resumen semanal | récapitulatif hebdomadaire | 每周回顾 |
| inventory count | conteo de inventario | inventaire | 库存盘点 |
| labor / payroll | mano de obra / nómina | main-d'œuvre / masse salariale | 人工 / 工资 |
| admin time / hours | tiempo / horas administrativas | temps / heures administratives | 行政工作时间 / 行政工时 |
| break-even | punto de equilibrio | seuil de rentabilité | 盈亏平衡 |
| illustrative | ilustrativo | à titre indicatif | 示意 |
| sample data | datos de ejemplo | données d'exemple | 示例数据 |
| fictional restaurant | restaurante ficticio | restaurant fictif | 虚构餐厅 |
| Get Started | Comenzar | Commencer | 立即开始 |
| Log In | Iniciar sesión | Se connecter | 登录 |
| Start free | Empiece gratis | Commencer gratuitement | 免费开始 |
| Pricing | Precios | Tarifs | 价格 |
| Healthy / Watch / Review (food-cost status) | Saludable / Vigilar / Revisar | Sain / À surveiller / À revoir | 健康 / 关注 / 需调整 |
| lb / oz / fl oz / gal / qt / pt | lb / oz / fl oz / gal / qt / pt | lb / oz / fl oz / gal / qt / pt | 磅 / 盎司 / 液量盎司 / 加仑 / 夸脱 / 品脱 |
| ea / each / unit | c/u / cada uno / unidad | pce / pièce / unité | 个 / 每个 / 单位 |
| kg / g / l / L / ml / case / dozen | kg / g / l / L / ml / caja / docena | kg / g / l / L / ml / carton / douzaine | 千克 / 克 / 升 / 升 / 毫升 / 箱 / 打 |
| hr / hrs / min (durations) | h / h / min | h / h / min | 小时 / 小时 / 分钟 |

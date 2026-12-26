# MiseView — Development Plan

Last updated: 2026-12-01 (overnight build) · Target: **launch ~2026-12-15** (founder, 2026-12-01; was beta 12-07).
Everything below runs against **staging** (Supabase `miseview-staging`, localhost app). Nothing is deployed to production.

## Decisions (approved by founder)
- Architecture from `docs/PHASE0_ASSESSMENT.md`: static marketing site kept; Next.js app; Supabase (Postgres, Auth, Storage, RLS); Netlify hosting; Anthropic for AI; Stripe (test mode first); Postmark for email.
- Domains: marketing **miseview.com**, app **app.miseview.com**.
- Pricing: one plan, **$179 / location / month**, in `public.plans` (configurable). No other tiers.
- Sold to many restaurants: **sales import must work with any POS** → generic CSV importer with column detection + per-restaurant confirmation (2026-12-01).
- **Costing:** current costs use the **latest approved invoice price**. Weekly P&L uses the prices in effect **that week**; finished weeks are **frozen** and never rewritten by later price or recipe changes (explicit, audited recalculation only) (2026-12-01).
- Recipes: bulk import from PDFs/photos with AI; manual entry with **unit dropdowns**; AI-assisted setup asks where purchased items go (recipe, ongoing usage like fryer oil, not food, resold) (2026-12-01).
- Founder approved up to **$5** of AI test spend for the overnight build (≈ $0.35 used; +≈ $0.40 receipt/category/button tests, +≈ $0.05 menu/marinade tests 2026-12-01 → ≈ $0.80 total).
- **Receipts** (restaurant supply store, warehouse club, grocery) go through the invoice scanner; **non-food items
  (pots, pans, cleaning, packaging) are flagged and kept out of food cost** (founder request 2026-12-01).
- **What counts as food cost** (Claude's default, 2026-12-01; founder may change): food categories + non-alcoholic
  beverages. Alcohol (tracked separately as pour cost), equipment, cleaning, packaging, other, tax and fees are shown
  on the P&L as "Not counted in food cost". Configured by `inFoodCost` in `app/src/core/categories.ts`.

## Status by feature
| # | Feature | Status |
|---|---|---|
| 1 | Registration & authentication | Built + browser-tested. Email links verified on founder's computer; cross-device links need template change (below) |
| 2 | Workspaces, roles | Built; role-based navigation. **Team invitations UI not built** (DB + tests exist) |
| 3 | AI invoice scanning & storage | Built + live-AI tested (incl. founder's real torn photo). Bulk upload, queue, retries, review, reopen |
| 4 | AI recipe scanning | Built + live-AI tested on a synthetic 2-recipe PDF (exact amounts, sub-recipe link) |
| 5 | Ingredient matching | Built: match purchases → ingredients, remembered per supplier item, suggestions, unlink forgets |
| 6 | Recipe & menu costing | Built: units, density, trim yield, sub-recipes, loop protection, plate cost, margin, food cost % |
| 7 | Historical ingredient pricing | Built: price history per ingredient, price-as-of-date, price changes |
| 8 | Menu profitability | Built: Menu tab with target colouring |
| 9 | Dashboard | Built: Overview (last week P&L, needs attention, price increases) + Spending history |
| 10 | AI advisor | Built + live-tested: read-only tools, cites only tool numbers |
| 11 | CSV sales imports | Built: any POS CSV, header detection, net-vs-gross, totals skipped, item → menu mapping |
| 12 | Stripe | **Not started** (plans table only) |
| – | Weekly P&L | Built: actual vs theoretical food cost, frozen history, new-data warning, recalculation |
| – | Setup assistant | Built: checklist, questions, AI suggestions, ongoing weekly usage |

## Overnight build (2026-12-01) — what was added
Migrations `20261202000003`–`…0008` (all applied to staging):
- `costing`: ingredients (dimension, density, yield %), invoice line → ingredient link + `cost_per_base`, remembered
  `supplier_items`, recipes / recipe_lines (sub-recipes), menu_items (+ POS aliases), ongoing_usage, ingredient_answers,
  sales_imports / sales_lines, pnl_weeks (frozen snapshots, audited), recipe_imports (+ private `imports` bucket),
  advisor_messages; RLS on all (kitchen roles vs owner/manager for sales/P&L/advisor); `ingredient_prices_as_of`,
  `ingredient_price_history`.
- `save_recipe` (atomic save), service_role grant for it, advisor allowance key fix, `price_changes_since`,
  FK `NO ACTION` (whole-organization delete robust to cascade order).
Engine (`app/src/core`): `costing.ts` (conversions, recipe/sub-recipe/menu/week costing), `quantity.ts` (fractions),
`csv.ts` (CSV parsing, header detection, dates), `matching.ts`, `display.ts`.
App tabs: Ingredients (+ Match purchases, detail), Recipes (+ editor, import), Menu, Sales, Weekly P&L, Advisor,
Setup assistant, new Overview dashboard.

### Bugs found and fixed during the overnight build (all covered by tests now)
1. CSV header detection skipped column 0 / header-row index (caught by unit test).
2. "Total" rows with the label in a non-item column were not skipped (unit test).
3. Server could not save imported recipe drafts (`save_recipe` not granted to service_role) → 0 recipes saved but
   status "done". Fixed grant; import now fails loudly if nothing was saved; DB test added.
4. Advisor allowance read the wrong entitlement key (allowance 0). Fixed; DB test asserts all AI features > 0.
5. Dashboard price increases compared against "price 30 days ago" (missed new items). Replaced with latest-vs-previous
   purchase (`price_changes_since`), DB-tested.
6. AI setup suggestions dropped when the model reworded names → now matched by list number.
7. "Unlink" didn't forget the remembered supplier match → fixed.
8. Sales import success message called total rows "unreadable"; importer kept the old file after import → fixed.
Preventive (not reproduced): FKs that were RESTRICT now NO ACTION so deleting a whole organization can't depend on
cascade order.

## 2026-12-01 (day) — receipts and non-food items
- Migration `…0009`: `equipment` category (pots, pans, utensils, appliances) on invoice lines and ingredients.
- **Bug fixed (financial accuracy):** the weekly P&L used whole invoice totals as "purchases", so cleaning supplies,
  equipment, alcohol, tax and fees inflated actual food cost. Now only food lines count (`splitPurchases`), and the rest
  is listed separately so every billed dollar is accounted for. Non-food ongoing usage (gloves) is likewise excluded
  from theoretical cost. `WeekData.version` 2; weeks frozen before this keep version 1 and are labelled as such.
- Invoice review: non-food lines highlighted with a "Not food · not in food cost" tag and a summary banner. Equipment
  lines are not offered for ingredient matching.
- Scanner: receipt rules (abbreviations, "#" = lb, "2 @ 38.99", instant savings as credits, bag/deposit fees), equipment
  category, never transcribe card/auth/member numbers; long receipts can be uploaded as several photos of one receipt.
- Tests: unit 102, DB 57/57 both modes, staging 14/14, live AI synthetic receipt pass, build/lint/typecheck pass;
  browser check on a synthetic receipt: banner "3 non-food items ($105.22)", P&L food $118.48 / $500 = 23.7%
  (was 51.2% with invoice totals), not-counted $105.22 + $24.00 + $8.53, billed $256.23.

### Follow-up (founder report: buttons dead; brioche/club rolls flagged non-food)
- **Dead buttons:** only in the extra test tab at `127.0.0.1` (Next dev blocks its scripts as cross-origin; the page never
  hydrated). Fixed with dev-only `allowedDevOrigins`. localhost and production were unaffected.
- **Bread flagged non-food:** the founder's two Thom's Bread lines were stored as `other` by the older prompt ("other for
  anything unclear"), and `other` became non-food. The current prompt reads the same photo as bakery (re-tested live).
  The two stored lines were corrected to `bakery`. Added a deterministic safety net (`checkCategory`): food words on a
  non-food line show an amber "looks like food" warning instead of the non-food highlight.
- Hand-added lines no longer default to "Other (not food)"; a category must be chosen. "Other" relabelled "Other (not food)".
- Receipts: an amount-only line is one unit (quantity 1), so receipt lines aren't all flagged "quantity/price missing".
- Live AI: 40-item category test all correct (no food ↔ non-food crossings); receipt, invoice, injection tests pass.
- Browser-tested every invoice button on a synthetic org: upload (single, multi-page incl. Up/Down order), add line
  (blocked without category), edit/category change, remove line, correct details, approve, reopen, delete, try again,
  list filters (status tabs, month).

## 2026-12-01 (day) — menu items built from parts; marinades attached to ingredients
Founder decisions: build menu items directly from parts; attach marinade-type costs to the ingredient; AI reads
"enough for 40 lb" or the app asks, and suggests only when asked (never used until confirmed).
- Migration `…0010`: `recipes.is_plate` (a menu item's hidden parts list), `covers_qty/unit/note` (what a batch is
  enough for, read from imports, hint only), `ingredient_addons` (N batches of a prep recipe per X of an ingredient; RLS,
  cross-org checks, audited), `save_menu_item` RPC (item + parts atomically), trigger: plates can't be sub-recipes.
- Engine: attached costs charged on the raw amount of the ingredient used, wherever it's used (plates, recipes,
  sub-recipes); loops reported, unconvertible units reported. Hand-checked: 5 oz chicken at $4/lb + 1/640 of a $13
  marinade batch = $1.3515625.
- Menu form: "What goes into one order" parts list (ingredients, prep recipes, recipes; amount + unit dropdown; new
  ingredient inline). Older items linked to a whole recipe open with that recipe as the first part.
- Prep recipe page: "Used on an ingredient" panel (prefilled from the import, "Suggest with AI" estimate clearly
  labelled, not saved). Ingredient page lists attached costs. Plate page shows the breakdown incl. marinade share.
- Setup assistant asks where unused prep recipes go. Recipe import reads "enough for 40 lbs chicken breast".
- Fixed gap: setup "Suggest with AI" had no monthly allowance check; now shares the advisor allowance (fail-closed).
- Tests: DB 62/62 both modes (new plates.test.mjs), unit 114 (attached-cost math), staging 15 (plate + marinade on real
  DB: $2.08, 23.1%), live AI recipe "covers" read (sauce left null). Browser on synthetic org: item $2.25 → marinade
  attached → $2.35 (= +5/16 lb x $0.325/lb), edit to 6 oz/no sauce → $2.57 (20.6%), unit required, setup question,
  delete removes the hidden parts list, all pages 200.
- Not verified: the coverage suggestion on real recipes (one synthetic run: estimated 32 lb vs 40 lb written, low
  confidence — which is why it is never used automatically).

## 2026-12-01 (afternoon) — Equipment tab: fryer oil per order; AI check for forgotten parts
Founder decisions: option C (oil per fried order from real data); fixed schedule OR log each change; split shared
oil by weight fried; anyone with a login can tap "Oil changed"; AI check automatic on new items + button; new
Equipment tab (fryers + other equipment); oil weight/volume from the oil type; flag anything that doesn't add up.
- Migration `…0011`: `equipment` (fryer size, oil ingredient, oil type/density, schedule or log), `equipment_menu_items`
  (what's fried + weight per order), `oil_changes` (any member, as themselves; kitchen roles delete), `ongoing_usage.equipment_id`.
- Engine `core/fryer.ts`: dumps (changes x size) + top-off (bought - dumped) split by weight fried; per-order oil cost;
  flags: no price, no sales, bought less than dumped, bought >2x what changes explain, no changes logged, <14 days of
  logs, no size. Hand-checked; invariant: every lb bought assigned to sold food exactly once.
- `lib/equipment/oil.ts`: 8-week window (or since every logging fryer has logs), grouped per oil ingredient; plate cost
  includes oil ("incl. $x fryer oil"); fried items without a number are "+" with "Fryer oil not included yet".
  Weekly P&L theoretical includes it automatically (menu cost). Flags oil also used in recipes / also weekly usage.
- Saving a fryer sets the oil ingredient's density from the oil type when missing and re-prices its purchases
  (35 lb jugs vs volume ingredient). "Create Fryer oil" makes a weight-measured ingredient.
- Other equipment (griddle, grill, smoker, soda, oven): weekly usage rows → weekly P&L.
- Menu: AI "commonly forgotten parts" check (auto after first save of a new item + button); suggestions only, prefers
  their list, offers to create missing ingredients, typical amounts only when the unit converts; respects attached
  marinades and fryer oil. Allowance-checked.
- Bug fixed (from overnight build): ingredient page "Used in recipes" query was ambiguous (two FKs to recipes) and
  silently showed nothing; same pattern avoided in the new code.
- Tests: DB 66/66 both modes (equipment.test.mjs), unit 122 (fryer.test.ts), staging 16 (fryer oil on real DB $0.375).
  Browser (synthetic org): AI check suggested dredge/pickles/sauce (not marinade/oil); fryer $0.2785/order
  (490 lb dumped + 110 top-off / 750 lb fried, $1.114/lb via canola density) → menu $2.58; log fryer short-history +
  oil-in-recipes flags; flat-top $3.25/wk; employee sees only equipment + Oil changed, logging works.
- Not verified: real fryer data; AI check quality beyond one dish (~1–2¢ per check).

## 2026-12-01 (evening) — full review: "every problem a restaurant could run into"
Four independent reviews (data size, money math, roles/security, restaurant workflows), then fixes. Part 1 is
commit f4ed743; part 2:
- **Food sales vs bar vs not-sales** (migration 0014): menu items are food or bar; unmatched POS items (gift cards,
  merch, tips, bar drinks) can be marked. Food cost % = food purchases ÷ **food sales** (P&L data version 3).
- **Sales import**: day-first dates (05/11) detected from the file or the restaurant's region, confirmable; timestamps
  converted to the restaurant's local date; overlapping imports blocked with a "replace the earlier import" option;
  non-English item names keep their letters (Unicode keys).
- **Deletes are safe**: an ingredient/recipe still used in recipes, menu items, marinades, fryers or weekly usage
  can't be deleted (message lists where); owner/manager only; menu items delete atomically (`delete_menu_item`).
- **Equipment saves are all-or-nothing** (`replace_equipment_items` / `replace_equipment_usage`).
- **Attached costs**: "Change" edits that row (changing the ingredient no longer leaves a duplicate).
- **Amounts** in recipes/menu accept 1/2, 1 1/2, ½, 1,000; errors name the line ("Line 3: …").
- **Recipe editor**: archived ingredients / no-longer-prep recipes stay visible on lines that use them; a prep recipe
  made in portions can only be used by the portion.
- **Setup assistant**: Undo / "Ask again" for answers; weekly usage belongs to a location (asked when there are
  several; unassigned rows are flagged); equipment usage is read-only there; fryer oil isn't asked about.
- **Inventory counts** on the P&L: opening + food bought − closing = used, % of food sales, with flags for
  negative use and stock that doubled/halved. Counts never change frozen weeks (computed on view).
- **Price-jump warning** on invoice review: unit cost > 3× or < ⅓ of the last price for that ingredient.
- Sign-in redirect check hardened (tabs/backslashes/other origins); "c" no longer means cup (on invoices it's case).
- P&L page loads weeks 4 at a time (7.5 s → 3 s on staging).
- Tests: unit 170, DB 73/73 both modes, staging 16/16, build + lint pass. Browser (synthetic org): inventory
  $400 + $118.48 − $380 = $138.48 → 27.7%; marinade delete blocked ("Attached to ingredients: Chicken breast").

## 2026-12-01 (late) — POS connections + Google sign-in
- **Square connection** (migration 0015): owner/manager clicks *Connect Square* (Sales → Connect your POS), approves
  read-only access at Square (OAuth code flow; scopes MERCHANT_PROFILE_READ, ORDERS_READ, ITEMS_READ), and MiseView
  pulls item sales: first 8 weeks, then re-checks the last 3 days (Square offline orders arrive up to 72 h late).
  Sync runs from *Sync now* and automatically (after the page is sent) when the dashboard, Sales or P&L page is opened
  and the data is over 6 h old. Rows land in `sales_imports`/`sales_lines` (source `square`), one import per
  location per day; unchanged days are left alone (no false "newer data" on frozen weeks); a day uploaded from a file
  wins. Net sales = gross − discounts (tax/tips excluded); refunds subtracted on the refund day; gift-card lines are
  auto-marked "not food sales". Square variations become "Burger (Double)" ("Regular" dropped).
- Tokens: AES-256-GCM with `POS_TOKEN_KEY` in `pos_tokens` (RLS on, no policies, no grants to signed-in users).
  Revoked/expired access → "Needs reconnecting". Disconnect revokes at Square and deletes tokens; imported sales stay.
- **Other POS** (Toast, Clover, Lightspeed, SpotOn, Revel, TouchBistro, Heartland): listed honestly as *not connected
  directly yet* with CSV export as the path; "I use this" records demand (`integration_requests`). Toast offers
  self-serve read-only API credentials to restaurants (Toast Web → Integrations → Toast API access), but its Orders
  API reference couldn't be read/verified, so it isn't built.
- **Google sign-in**: "Continue with Google" / "Sign up with Google" (Supabase OAuth, PKCE via `/auth/callback`;
  first-time Google users go to onboarding). Hidden until `NEXT_PUBLIC_GOOGLE_SIGN_IN=on`.
- Tests: unit 177, DB 76/76 both modes (pos.test.mjs), staging 21/21 (pos.int.test.ts: fake Square on the real DB:
  paging, matching, re-sync no-op, file wins, one sync at a time, revoked → reconnect). Browser: Connect button reaches
  Square's sandbox authorize URL with the right scopes; cancel/forged returns handled; placeholder connection showed
  location linking, *Sync now* → "Needs reconnecting", Disconnect; Google button reaches Supabase (provider not yet
  enabled there).

## 2026-12-01 (night) — menus from the POS, sync hardening
- **Menu import** (Menu → Import from POS): from Square's item library (ListCatalog ITEM/ITEM_VARIATION/CATEGORY;
  variations become "Burger (Double)", same names as sales) or from any POS's item/price CSV (columns auto-detected,
  changeable). Review screen: new items / price changes / no fixed price; nothing changes until Apply. New items
  have no parts yet; past unmatched sales under the same name are matched to them.
- **Automatic menu prices** from Square once a day for matched items (on by default; switch on Connect page; items
  whose price differs by location are left alone). Menu page says how many prices changed and how many Square items
  aren't on the menu.
- **Sync hardening** (migration 0016): one-week pieces within a ~20 s budget (a big first sync continues next run);
  Square 429/5xx/network errors retried with back-off (Retry-After honoured); after a failure, automatic retries
  wait 30 min (no retry storm on every page view); hourly scheduled job `netlify/functions/pos-sync.mts` →
  `POST /api/cron/pos-sync` (Bearer `CRON_SECRET`, ≥32 chars) so sales stay current when nobody opens MiseView.
- Toast: still not built. Its Orders/Menus API reference pages return 403/404 to us; hostnames are issued per client.
- **Independent review → 12 fixes** (migration 0017):
  - Each POS day is written in ONE transaction (`replace_pos_day`) under a per-location advisory lock shared with file
    imports (`drop_pos_days` after a file is saved): no half-written or duplicated days; a file always wins.
  - The time budget is enforced inside Square calls (timeouts and retry waits capped; nothing starts after it); the
    first week always runs so every run makes progress.
  - A menu-sync failure no longer marks the sales sync as failed.
  - Re-linking a Square location removes the old location's synced sales (no double count); the new link is
    validated before the old one is removed.
  - Deleting an uploaded file re-pulls its days from Square (`resync_from`).
  - Ambiguous prices (two sizes matched to one menu item, two Square items sharing a name) are never auto-applied.
  - Inactive locations don't sync, and still-linked inactive ones are shown so they can be unlinked.
  - Day boundaries use each location's time zone.
  - Disconnect revokes only this connection's token when another restaurant shares the Square account.
  - Connect, disconnect, link and auto-price changes are written to the audit log.
- Tests: unit 181, DB 77/77 both modes, staging 25/25 (POS 9/9 incl. file-delete re-pull, inactive location) (8 weekly pieces × 2 pages, menu price 12 → 13.50, budget 0 → partial then
  complete, back-off). Browser: file menu import → 3 added → re-upload → "$12.00 → $12.50" applied (test items deleted).

## 2026-12-01 (late night) — Toast by access key; menus added automatically
- **Toast** (migrations 0018–0020): the restaurant creates read-only *Standard API access* credentials in Toast Web
  (Integrations → Toast API access → Manage credentials → Create new credentials → Standard API; scopes orders:read,
  menus:read, restaurants:read) and pastes the API access URL, client ID and client secret on Sales → Connect your
  POS (step-by-step instructions on the page). MiseView checks the key with Toast, stores it encrypted, and each
  location's GUID (from Toast's email) is checked by reading that location's orders before it's linked.
  Only `https://*.toasttab.com` hosts are ever called with a customer's key.
- Toast sync: one business day per piece (`ordersBulk?businessDate=`, pages of 100, ≤5 req/s), voids/deletes skipped,
  refunds subtracted, gift-card sales flagged, house-account payments ignored; re-checks 14 days (late refunds).
  **Toast's docs don't say whether a selection's price is per unit or the line total, or whether add-ons are in it**,
  so MiseView decides from the data: the reading must add up to each check's own pre-tax amount on ≥95% of the checks
  that can tell the readings apart (and of all checks). If no reading adds up, nothing is imported and the restaurant
  is told to upload files for those days. Stored as `pos_connections.price_mode`.
- **Menu items arrive automatically** (Square and Toast) once a day: items the POS has never shown before are added
  with `source` and `auto_added_at`, no parts, and flagged **Needs details** (what goes in it / a price) at the top of the
  Menu page. Items with more than one price are added without one. Items marked "not food sales" on the Sales page are
  never added; deleted ones don't come back (`pos_menu_seen`). Past unmatched sales are matched to new items unless
  marked (`match_sales_to_menu`). File menu imports pre-select everything, including items without a price.
- Second independent review → 9 fixes: price-reading inference counts only deciding checks and refuses mismatches;
  Toast 1-day pieces + cron fair share (≤9 s each, least-recently-worked first); a re-pull of old days moves forward
  and "synced through" never goes back; marks respected; deleted items stay deleted; mixed prices never auto-applied;
  one failing POS doesn't stop the other; Square card/disconnect visible even when Square isn't set up; unlinking
  keeps sales history; one POS per location (a day from the current POS replaces another POS's synced day).
- Tests: unit 187, DB 79/79 both modes, staging 29/29 (Toast fake: refuses non-adding data, line reading, day sales,
  auto-added + flagged menu items, marked item never added, deleted item stays deleted). Browser: Toast instructions +
  form, non-Toast URL rejected, "Needs details" banner/badge. **Not tested against a real Toast account.**

## 2026-12-01 (night, cont.) — look & feel
- App restyled to match miseview.com (navy sidebar with icons, navy page-header panels, white cards on mist, sign-in
  pages on the site's navy hero). Pop-ups opened from header buttons stay light and on top.
- Clicks feel instant: removed the fade-in (it delayed content ~0.7 s); `(app)/loading.tsx` shows a skeleton at once
  (production: ~8 ms to respond). Full page time is now dominated by database distance (~120 ms per round trip from
  the founder's PC to staging; expected ~10 ms when hosted in the database's region).
- **Spending & food cost** page (migration 0021 `sales_by_month`): headline numbers for the chosen month with change vs
  the month before; interactive line chart (food sales blue, food cost amber dashed, left after food cost green; legend
  toggles; hover readout; click a month); "Every month" table with food cost % pills and a meter against the target,
  12-month totals. Months without invoices/sales are gaps and "no sales", never $0. Chefs see purchasing only.
  Food cost = food purchases (same rule as the weekly P&L), not adjusted for inventory. Hand-checked on synthetic months.
- Overview "Needs attention" lists menu items that need details. Team list in a card. Sidebar fits short windows.
- Tests: unit 187, DB 80/80 both modes, staging 29/29, build + lint pass.

## 2026-12-01 → 02 (overnight) — launch blockers and legal protection
- **Locations** page: add / edit / close / reopen; Stripe quantity follows open locations (sandbox test 1→2→1).
- **AI reading on Netlify**: background function (15 min) + 5-minute sweep (see above); smoke-tested locally.
- **Team invites** (migration 0025): invite by email (Postmark when set) or copyable 7-day link; roles; revoke;
  remove; leave; sign-up/log-in from an invite returns to it. Owners invite managers; managers invite chefs/employees.
- **Error alerts** (migration 0026): server errors (instrumentation.ts) + failed POS syncs, webhooks and invoice
  reads → app_errors (scrubbed, grouped) → email to ALERT_EMAIL hourly at most; /admin/errors for ADMIN_EMAILS.
- **Edit conflicts**: recipes, menu items, invoice lines refuse a save from an older copy (no silent overwrite).
- **Account & data**: ZIP export of all tables (formula-safe CSV); delete restaurant (cancels Stripe first, removes
  files, cascades); delete login (blocked while sole owner).
- **Approval**: price jumps require "I've checked" on the server too. Readable not-found pages. Restaurant switcher.
- **Legal**: full Terms + Privacy drafts on branch `legal-drafts` (NOT published: placeholders for company name,
  state, county, address; needs lawyer review). In app: terms agreement recorded at restaurant setup (migration 0027),
  auto-renewal consent tick-box with first charge date before checkout (recorded), estimates / AI / not-advice
  footer. Accessibility: jsx-a11y check clean; contrast fixes to WCAG AA. Signup honeypot against bots.
- Tests: unit 191, DB 87/87 both modes, staging (billing 8/8, POS, Toast, errors, concurrency, account) all pass.

## 2026-12-02 — independent review: every finding fixed (migrations 0028–0029)
- **Access is enforced on the server**, not only on screen: every page/action of a restaurant without access goes to
  Billing (proxy passes the path; `requireWorkspace` checks `my_org_access`); Billing, Account & data, Team, export
  and admin stay open. Staff see "access is paused, ask the owner" on Billing (no redirect loop).
- **One free trial per person and per card**: `profiles.trial_used_at`; `trial_cards` (card fingerprint → first
  subscription); a second trial with the same card is ended at once (bills normally). Billing page matches.
- **Beta discount by the server only** (see pricing above); /admin/beta (ADMIN_EMAILS) marks up to 20.
- **Deleting a restaurant** cancels every Stripe subscription of the customer and expires open checkouts, deletes
  the data, then the files (errors reported); a webhook for a deleted restaurant cancels its subscription. The screen
  says prepaid time isn't refunded.
- **Locations**: only owners add/close/reopen (database trigger), max 50; closed locations refuse invoices and sales
  files. Daily Stripe safety net (`/api/cron/billing-sync`, Netlify `billing-sync` 09:17 UTC) fixes a billed count
  that drifted.
- **Background reader**: no new read starts unless it can finish inside the 15-minute limit; restaurants take turns
  (3 items each per round); work list from `orgs_with_queued_work`; preview deploys call their own worker.
- **Invites**: only with access, 20 per restaurant per day, neutral subject; another owner can't be removed. Invited
  staff tick the Terms box (recorded); a failed Terms record stops setup instead of being ignored.
- **Export** compressed (deflate; opens in Windows) and fetched 5 tables at a time; P&L rows ordered by id.
- **Error log** stores page addresses without invite tokens, ids or query strings.
- **Invoice line edits**: the save itself checks the line wasn't changed since it was loaded.
- Tests: unit 192, DB 90/90 both modes, staging 45 (+5 live-AI skipped) incl. billing 12/12 (trial per card, beta
  coupon, deleted-restaurant cancel, daily safety net); production build OK; browser: blocked synthetic restaurant
  redirected from /, /invoices, /equipment; /team, /billing (paused message), /account open; /admin/beta renders.

## Next (in order) — to launch ~Dec 15
- [ ] **Founder**: business entity (LLC) + legal name/state/address for Terms/Privacy; lawyer review of branch
  `legal-drafts`; E&O + cyber insurance; Postmark account + domain DNS; publish the Google app; rotate leaked
  secrets (Google M-JQ, Supabase staging key); Anthropic spending limit; Stripe renewal reminder emails on.
- [ ] Website copy at launch: pricing/trial/annual text on miseview.com still says early access (accurate today).
- [ ] **Toast with one real restaurant**: confirm the price reading MiseView picks, page numbering (we start at 1), and
  that the location GUID check works; compare one day with Toast's own sales summary.
- [ ] **Square developer app** (free): create it, put sandbox credentials in `.env.local`, add the redirect URL, test
  with a Square sandbox seller; then production credentials in Netlify.
- [ ] Netlify env: `CRON_SECRET` (random, ≥32 chars), `POS_TOKEN_KEY`, Square keys; confirm the hourly
  scheduled function runs (untested: nothing deployed).
- [x] **Google sign-in**: enabled in Supabase staging 2026-12-01; button appears automatically; founder signed in with
  Google (landed on onboarding: different email from the original account). Before launch: add the live URL in Google
  Cloud + Supabase redirect URLs, publish the Google app (out of Testing), delete the secret posted in chat.
- [ ] **Founder review** of the new tabs with real data (see morning report in chat).
- [ ] Team invitations UI + invite emails (needs Postmark).
- [ ] Postmark SMTP in Supabase (Supabase built-in email only reaches the founder's address, few/hour).
- [ ] Email templates → `/auth/confirm?token_hash=…` links (works across devices).
- [x] Reading on Netlify: app requests (and after()) are capped at ~60 s on Netlify (docs), so AI reading runs in a
  background function (15 min; scripts/build-worker.mjs bundles src/lib/queue/run.ts) started after uploads and by a
  5-minute sweep; locally it still runs via after(). Untested on Netlify itself (nothing deployed).
- [ ] Netlify: `app/netlify.toml` + `DEPLOY.md` checklist ready (founder said yes to preparing hosting). App site
  (app.miseview.com) on staging first; confirm background reading via `after()` completes on
  Netlify, or move queue processing to a Netlify background/scheduled function.
- [ ] Production Supabase project (Pro plan, ~$25/mo, needs founder approval), backups, separate keys.
- [x] Stripe billing built and tested in the founder's Stripe sandbox (migration 0022): 14-day free trial (no card),
  Checkout at $179 × active locations (trial stays free), customer portal, signed webhooks, access pauses when a
  trial/subscription ends (data kept, AI off), founder orgs stay 'beta'. Product tax code txcd_10103001 (Stripe's
  Managed Payments is on by default in this account). Tests: billing.int.test.ts 6/6 against the sandbox.
- [x] Founder decisions 2026-12-01 (migration 0023): 14-day trial WITH a card (Stripe Checkout,
  payment_method_collection always; one trial per restaurant); new restaurants have no access until they start it
  (onboarding → Billing); monthly $179/location or annual $2,148/location (12×); beta restaurants pay the same
  monthly. Pricing (founder, 2026-12-01, migration 0024): monthly $179/location; annual $1,948/location
  (12 × $179 − $200 per location); beta restaurants: a further $100 off the annual invoice per restaurant, EVERY year
  (coupon miseview-beta-annual-100-yearly, forever, annual product only) → $1,848/yr for one location (saves $300 in
  total); at most 20 beta restaurants (founder). Since the review (migration 0028) the coupon is applied by the server
  to restaurants the founder marks at /admin/beta; the public BETA300 code is switched off (anyone could type it).
  Founder's own orgs stay 'beta' (complimentary).
  Sandbox tests 7/7.
- [ ] Stripe before launch: business details + bank account; activate the Customer portal (Settings → Billing →
  Customer portal); Managed Payments chosen (founder, 2026-12-01: Stripe handles sales tax; checkout requests it
  explicitly); add the webhook endpoint
  (https://app.miseview.com/api/stripe/webhook, events customer.subscription.*, checkout.session.completed,
  invoice.paid, invoice.payment_failed) and put its signing secret in Netlify as STRIPE_WEBHOOK_SECRET; live key only
  with STRIPE_LIVE_APPROVED=yes after the founder's go-ahead.
- [ ] Account/org deletion + data export; legal pages review; app CSP with nonces.
- [ ] Cleanup of stale `uploading` invoices/imports; CI on GitHub Actions.
- [ ] **Rotate the staging Supabase secret key** (it was pasted in chat on 2026-11-30).

## 2026-12-02 — weekly recap: Monday email + Overview card (migrations 0030–0031, branch feature/weekly-recap)
Founder request: a recap every Monday by email, also on the Overview. Last finished week, ranked by dollars a week:
- Ingredient price rises vs 8 weeks earlier, priced on what last week's dishes used (`core/recap.ts`; drops shown as
  good news).
- Bought vs used over 4 weeks per ingredient (approved food invoice lines vs recipe usage of food sales), when the gap is
  at least $15/week and 12%.
- Dishes sold above target food cost with a complete cost: a price raise of at most 10%, rounded up to 50 cents, with
  the monthly effect "if you sell the same number". Deterministic text, no AI; numbers come from the weekly P&L/engine.
- Stored in `weekly_recaps` once its P&L week is frozen (read: owners/managers; written by the server only); dropped
  when the week is recalculated. `recap_emails` (server only) stops duplicates; a failed send is retried next hour.
- Email: hourly Netlify function `weekly-recap` → `/api/cron/weekly-recap` (CRON_SECRET); Monday 7 a.m. local, Tuesday
  catch-up; restaurants with access only; owners/managers with `profiles.weekly_recap_email` on (Account page toggle;
  signed one-click unsubscribe link `/api/recap/unsubscribe`: GET shows a button, POST turns it off; List-Unsubscribe
  headers). Bug found and fixed while testing: the server lacked the grant for `ingredient_prices_as_of` (0031).
- Tests: unit 207 (recap math 9, email/timing/link 6), DB 94/94 both modes (recap RLS 4), staging 50 passed + 5 skipped
  (recap email job 5, Postmark intercepted), lint/tsc clean, production build OK. Checked in the browser on the sample
  restaurant (Overview card, Account toggle on/off, unsubscribe link with a synthetic user). Preview:
  `docs/weekly-recap-email-preview.html` (sample data).
- Not verified: a real email through Postmark (not set up yet) and the Netlify schedule (nothing deployed).

## 2026-12-02 — stock going out, price insights, recap review fixes (migrations 0032–0034, branch feature/stock-out-and-insights)
Founder: "a way to take away product from invoices... we sell 2 cases of chicken a week to a food truck".
- **Sold or moved out** (`/invoices/out`, linked from Invoices; owners/managers/chefs). Entry = item, amount (cases as on
  the last invoice, or weight/volume/count), date, why (sold / moved / other), who, what they paid (records only, never
  food sales), repeat weekly for 4/8/12 weeks. `stock_out` stores the base amount; `stock_out_valued()` values each
  entry at the latest approved price on or before its date (typed-in value only when the item has no invoice price;
  unpriced entries are counted and flagged, never guessed). Removing only sets `deleted_at` (no delete privilege, 0034),
  so a frozen week shows "new data" and can be recalculated.
- Taken off food purchases in the weekly P&L (`WeekData.stockOut`; bar items off the bar, non-food off non-food), in
  Spending (new "Sold or moved out" column when used), and in the recap's bought-vs-used check. In the export and the
  ingredient-delete check. Core: `core/stockout.ts`.
- **Invoice price impact** (invoice page, owners/managers): each changed price vs the price before the invoice date x the
  last 4 weeks of recipe usage = dollars a month (`core/insights.ts`, `lib/insights/invoice-impact.ts`). Nothing shown
  without recent sales.
- **Cheaper supplier** in the weekly recap: same item bought from another supplier in the last 60 days at least 5%
  cheaper, priced on last week's usage ("if it's the same quality").
- Independent review of the recap (8 findings), all fixed: email waits until the week's data is in (week final, or the
  last day's sales imported) and says numbers are as of sending; week chosen consistently for any week start, never at
  night; credit lines count in bought-vs-used; fryer oil skipped there; claims are 'sending' → 'sent' with stale
  claims retried after 15 min (0033); cheap checks before building; restaurant list paged; price raise never over +10%.
- Pre-existing bug fixed: price-jump warnings compared against an arbitrary earlier price once an item had a long
  history (1,000-row cap, unordered); now paged and sorted by date and approval.
- Tests: unit 219, DB 99/99 both modes (stock out 5), staging 54 + 5 skipped (stock out 2, recap 7), lint/tsc clean,
  build OK. Browser on the sample restaurant: recorded and removed an entry through the form; Nov 16 week showed
  $3,563.40 (= $3,818.90 − $255.50), "Frozen · new data" after removal, $3,818.90 after Recalculate; Spending and the
  recap reconcile to the cent; invoice impact card; no horizontal scroll at 952 px or phone width (a wide-table fix).
- Sample restaurant got 5 weeks of food-truck chicken (extra cases on the invoices + matching stock out) and a cheaper
  second supplier (Restaurant Depot, sample) for butter and cheddar.
- Later (founder): all 208 sample invoices deleted, with the sample's saved P&L weeks and recap. Skips untouched.

## 2026-12-02 — Spending to date, iPhone HEIC (branch feature/spending-to-date)
- Spending: "So far" cards for week, month and year to date (restaurant's week start and time zone): food sales, food
  cost, left after food cost, food cost % (`core/periods.ts`). Same rules as the monthly table.
- Fixed (older): Spending showed $0 food cost and 0% for months with sales but no approved invoices. No invoices now
  means unknown ("—"); year % and "left" use months with both sales and invoices.
- iPhone HEIC (`lib/uploads/photo.ts`, invoices and recipe import): pickers ask for `image/*`, so iPhones convert HEIC
  to JPEG when uploading; HEIC that still arrives is opened by the browser where possible (Safari) and saved as JPEG,
  recognised by type, name or file bytes; other browsers get clear steps. Any other image the browser can open (GIF,
  AVIF) and photos over 10 MB become JPEG. No HEIC decoder is bundled: the available ones are LGPL and HEVC decoding has
  patent licensing, so not worth the legal risk. The server still accepts only JPEG/PNG/WebP/PDF.
- Not verified on a real iPhone (no device here): the automatic HEIC→JPEG conversion is iOS behaviour for
  `accept="image/*"`; tested in Chromium with a HEIC header (steps shown), GIF (→ JPEG) and JPEG (unchanged).
- Tests: unit 226, staging 55 + 5 skipped, lint/tsc clean, build OK.

## Not yet verified
- Anything on Netlify (nothing deployed). Background processing after the response (`after()`) on serverless.
- Sign-up email links on a phone (needs deployed URL + template change).
- Real POS exports from Square/Toast/Clover (importer tested with synthetic CSVs shaped like typical exports).
- Square connection against real Square (sandbox or live): only tested with a fake Square on the staging DB.
- Google sign-in end to end (needs Google enabled in Supabase).
- Square catalog against real Square (variation nesting, location price overrides); Netlify scheduled function.
- Toast against a real Toast account (only a fake Toast shaped like the published docs).
- Recipe import on real handwritten recipe cards (tested on a synthetic PDF only).
- Real store receipt photos (faded thermal paper, curled, long receipts in several photos); tested on a synthetic receipt PDF.
- Multi-location P&L filter (built; tested only with one location).

## Known limitations
- Count ↔ weight (e.g. "1 onion" vs onions bought by the lb) needs the ingredient's "weight of one piece";
  without it the line shows "can't convert".
- Two people editing the same recipe, menu item or invoice line: a save from an older copy is refused with a clear
  message (nothing overwritten); the person reloads and redoes their change (lib/concurrency.ts).
- The P&L page computes live weeks on view (~3 s on staging); may need caching for restaurants with years of data.
- Recipe import links ingredients only on an exact name match; otherwise the line is a draft with a one-click suggestion.
- Theoretical cost excludes sold items not matched to the menu (shown as a warning with the $ amount).
- Deleting a sales import or invoice after a week is frozen does not trigger the "new data" warning (only additions do).
- A sole owner can't delete their login while the restaurant exists (by design): they delete the restaurant first (Account & data).
- Audit-log rows of deleted organizations keep `org_id = null` until the deletion procedure purges them.

## External setup status
| Service | Status | Notes |
|---|---|---|
| GitHub | Done | Private repo `codymaclaren4-byte/miseview` |
| Supabase | Staging live | `miseview-staging` (ref `hgtvtyyaluwgdvzaxylo`), free tier, migrations through `…0035` |
| Anthropic | Working | Key in `app/.env.local`; Opus 5.5; invoice ≈ 3 ¢/page, recipe ≈ 3.5 ¢/page, advisor ≈ 2–6 ¢/question |
| Netlify | Existing site only | App not deployed |
| Postmark | Not set up | Needed for invites + customer sign-ups |
| Stripe | Sandbox connected | Test key in `app/.env.local`; billing tested end to end in the sandbox |

## Test results (latest run 2026-12-02; see the session notes above for counts, the table below is from 2026-12-01)
| Suite | Command | Result |
|---|---|---|
| Unit: engine (decimal, units, invoice checks, costing, quantities, CSV, POS sync), image prep, token sealing | `cd app; npm test` | 187/187 pass |
| Database RLS/isolation/roles/RPCs/costing tables, both grant styles | `cd supabase/tests; npm test` (+ `MISEVIEW_DB_DEFAULTS=legacy`) | 85/85 pass (both) |
| Staging integration (invoice pipeline mocked AI; costing + frozen P&L) | `cd app; npm run test:staging` | 36/36 pass (+5 live-AI tests skipped unless `RUN_LIVE_AI=1`) |
| Live AI (synthetic invoice exact transcription; prompt injection ignored) | `RUN_LIVE_AI=1 …live-extraction` | 2/2 pass |
| Public scanner (offline) | `cd site; npm test` | 13/13 pass |
| Build / typecheck / lint | `cd app; npm run build; npm run typecheck; npm run lint` | pass |
| Browser (localhost → staging, synthetic org, deleted after) | manual | Match purchases (grouping, unit costs, latest price), recipe ($3.03 hand-checked), menu (24.2%), sales import ($530, net not gross, total row skipped), P&L (43.0% / 22.9% hand-checked; frozen after price rise; late invoice → warning → recalc 50.9%), recipe import (live AI, 1 ½ cup → 1.5, sub-recipe link), setup (AI suggestions, gloves $6.00/wk), advisor (all cited numbers correct), dashboard |

## 2026-12-03 — launch readiness (branch feature/launch-readiness, migration 0035)
Three independent read-only audits (app journey, marketing site, deployment/security); every verified finding fixed:
- Website (`site/`): Log In / Get Started go to app.miseview.com (links + 301 redirects); pricing, 14-day trial (card
  required), annual $1,948 and cancellation copy match the app everywhere incl. FAQ JSON-LD; built features marked
  available, "Also in the app" list on product.html; security page reflects what exists; calculator charges one
  subscription per location; contrast and copyright-year fixes; Node 24 for the site build. Terms/Privacy untouched
  (lawyer; launch blocker in `LAUNCH_CHECKLIST.md`).
- Billing: 7-day grace after a failed payment now counts from the first failure (`past_due_since`, 0035; before, it ran
  from the moved-forward period end). Webhook always processes (idempotent re-read from Stripe); a refused live key logs.
- App: Square/Toast labelled Beta; SQUARE_ENVIRONMENT must be exact; onboarding has Sign out; client gate matches the
  server's open pages (Team); managers see "not started" correctly; trial length from `plans`; browser crashes reported
  (signed-in only); sales CSV limit 4 MB (request size); content security policy in production (tested with a local
  production build: no violations, Supabase allowed, other hosts blocked).
- Ops: pos-sync secret length + timeout; reader warns when CRON_SECRET is missing on Netlify; `EMAIL_LINK_SECRET`;
  `.env.example` complete; DEPLOY.md rewritten (Supabase auth settings and email templates, Postmark approval/SMTP/DNS,
  Google consent screen, Stripe live-mode repeat steps, preview-scope secrets, marketing site, Square); new
  `LAUNCH_CHECKLIST.md`; GitHub Actions CI (build verified with placeholder values only).
- Tests: unit 226, DB 102/102 both modes (grace 3), staging 55 + 5 skipped, site 13/13, lint/tsc clean, build OK.
- Not verified: Google sign-in and Stripe redirects under the CSP (would sign the founder out locally); first CI run
  on GitHub (runs on push).

## 2026-12-03 — iPhone: installable app (home screen)
Founder: "make an iOS app". Built now: MiseView installs from Safari (Share → Add to Home Screen) and opens full screen
with its own icon. `app/src/app/manifest.ts` (standalone, icons 192/512 + maskable, shortcuts to Upload invoices and
Weekly P&L; served without sign-in via the proxy matcher), `appleWebApp` metadata (title, black status bar), icons in
`app/public`, and a dismissible tip on the Overview for iPhone/iPad when not installed (`components/InstallHint.tsx`,
tested). Website FAQ: "Is there an iPhone app?" (honest: no App Store app yet). Verified in the browser: manifest 200
signed out, icons 200, tags present, tip hidden on desktop. Not verified on a real iPhone.
A native App Store app needs the founder's Apple Developer account ($99/year) and a Mac (or a cloud build service), and
Apple rejects apps that are only a website in a frame (guideline 4.2): it would need native features (e.g. camera
scanning with on-device cropping, push notifications for the Monday recap) to be worth building.

## 2026-12-03 — pressure test (app/test/pressure.int.test.ts) and immediate location charges
- Pressure test on staging: PRESSURE_N restaurants across 10 business models (burger bar, fine dining with nested
  preps, pizzeria with a prep inside a prep, coffee shop with non-food cups, bar-heavy gastropub, 3-location taqueria,
  diner selling chicken to a food truck incl. an unpriced item, bakery with density/each-weight conversions, catering at
  8x volume with supplier credits, vegan bowls with high trim loss), 6 weeks each: invoices with fees/credits and one left
  in review, daily sales per location, stock out. An independent answer key (own decimal math, no app code) checks the
  weekly P&L (sales, purchases, theoretical, %), per-location P&L, Spending month-to-date, stock-out values, recap rules,
  tenant isolation, and (PRESSURE_PAGES=1) that 19 pages render per owner. PRESSURE_SELFTEST=1 plants a 1% error in the
  key: verified the test then fails.
- Results: N=5, N=10 and N=20 all passed. N=20: 480 P&L figures, 12 per-location, 20 month-to-date, 14 stock-out
  values, 20 recaps (60 items), 200 isolation probes, 380 page loads, 0 mismatches; built and checked in 603 s.
  Under 20 restaurants in parallel: weekly P&L 0.9 s average (max 2.3 s), recap 4.0 s, pages 0.38 s average (8.3 s
  max = first compile in dev). All test data removed afterwards.
- Founder decision: adding a location charges right away (prorated, `always_invoice`), closing one leaves a credit
  (no refund), nothing during the trial; failed card → past due with the 7-day grace. Locations page says so. Stripe
  sandbox test: invoice `subscription_update` paid at once, customer credit after closing, no refund (billing 12/12).

## 2026-12-03 — launch-risk sweep (after merging launch readiness)
- First GitHub CI run on main: all green (type check, lint, unit tests, Netlify build, database tests both modes).
- Repository is PUBLIC. Full git history scanned for keys: only fake test strings. Founder item added to
  LAUNCH_CHECKLIST (make it private).
- Production build checked in the browser: CSP blocks nothing on 17 app pages; Supabase → Google sign-in hand-off works.
- Billing fixes (Stripe sandbox, 15/15; the 3 new tests fail on the old code):
  - `syncSubscription` never lets a different subscription replace the restaurant's current one while that one is
    live in Stripe (late `customer.subscription.deleted` for an old subscription used to lock a paying restaurant out).
    A duplicate that is still in its trial is cancelled before it can bill; a paid duplicate is logged for a refund.
  - `checkoutUrl` asks Stripe (not our copy) whether a live subscription exists, closes older open checkout pages,
    and creates the Stripe customer with an idempotency key (two quick clicks → one customer).
  - One-trial-per-card test now uses a second restaurant (a second trial at the same restaurant is a duplicate).
  - Billing page wording now matches the charge-right-away decision.
- Team: managers can cancel only chef/employee invitations (migration 0036 + action check; DB test fails without it).
- Sign-in: signing out from an invitation returns to it after signing in; a signed-in visit to /login?next=… goes to
  that page (safeNext still blocks outside addresses).
- Netlify: the invoice reader detects Netlify by SITE_ID too (NETLIFY may only exist at build time), and logs why if it
  falls back. Website scanner AI timeout 50 s, no retry (Netlify cuts functions at ~60 s). App `engines`: Node ≥ 22.
- DEPLOY.md: variable scopes vs deploy contexts, secrets-scanning note, wait for DNS before testing sign-in, a check
  of the background jobs after the first deploy.
- Reviewed and fine: password-reset/confirm emails use token_hash links (work across devices); AI spend is blocked in
  the database once access lapses; open-redirect guard; last-owner protection; role changes.

## 2026-12-03 — Spending: All time card + labeled estimates (founder request)
- Fourth "so far" card, **All time**, from the restaurant's opening date (`organizations.opened_on`, migration 0037,
  set inline on the card by owners/managers; not in the future). Without an opening date it starts at the first invoice
  or sale. Cards are 2×2 (4 across only on very wide screens, stacked on phones).
- Founder decision: when invoices or sales don't reach back to the start of a period, the card shows an **estimate**,
  clearly labeled: amber "Estimated" badge, "≈" on each affected number, and a note naming the estimated dates and the
  per-day average used. Sales and food cost are filled separately (each from its own first date); left and % follow.
  Rule (`core/periods.ts fillBeforeFirst`): days from max(period start, opening date) to the day before the first real
  record × (real total from first record to today ÷ those days). Never before the opening date, never over real data,
  and not at all with under 4 weeks of history (the card says when estimates will start). Stored data is unchanged;
  the monthly table, P&L and recap stay real-data only.
- Tests: 5 new engine tests; DB test that chefs/other restaurants can't set the opening date. Checked in the browser on
  the staging sample restaurant (opening date set to 2025-03-01 there).

## 2026-12-03 — Marketing site: homepage redesign (founder: "professional but addictive", ref. dji.com/flip)
- New homepage (site/public/index.html + home.css + scenes.js): dark cinematic hero (pointer spotlight, tilting
  invoice + phone), sticky chapter bar and reading progress, and scroll-pinned scenes driven by normal scrolling:
  words light up (the problem), the invoice is scanned line by line into priced data with "totals match", chicken
  $2.12 → $2.35 re-costs three plates and the monthly profit, a margin ring fills, and a sideways "where profit leaks"
  gallery. Then a numbers band, a "drag the price of chicken" toy, and "in the app today" tiles (with what isn't built).
- Kept as they were: savings calculator, break-even, pricing, founder, FAQ, final CTA, footer, forms, analytics.
  Removed from the homepage: old story, pain list, labor table, feature tabs and the sample demo (the demo page and
  live scanner are unchanged at /demo). /#savings now points at the numbers band.
- Honest: every number is the same fictional sample as before, labeled illustrative; no testimonials or results.
- Reduced motion / no JS: finished states, no pinning. A scene that doesn't fit the screen (short phones) unpins.
  Checked in the browser at 1440×900, 1280×720, 375×812 and 375×667; no sideways scroll; site tests 13/13.
- Other pages still use the previous look (shared style.css untouched).
- Hero rework (founder's nine-pass guide), same branch: Bricolage Grotesque (self-hosted, OFL) in two weights site-wide;
  homepage palette from the hero photo (deep #0F0E0C, light #ECEAE6, MiseView blue as the rare accent; orange/cream
  removed); fake invoice/phone UI replaced by one AI-generated photo (founder-supplied: wide, tall and close-up in
  site/public/img); headline bottom left; one priced button; four specs; a viewfinder locked on the CHKN BRST line.
  The hero is one pinned shot (scenes.js `hero`): camera pushes into that line, the tag grows into a card (read →
  re-costed dishes, sample data), then a match cut to the close-up before the scan scene. Statement scene moved after
  the margin ring.
- Founder didn't like the AI look: hero is now a real photograph, "Torn receipts hanging from a metal dispenser" by
  mediha ekici (Unsplash License, free; credited on the hero). Portrait 2000×2500 (+1100w for phones) in
  site/public/img. Wide screens: photo on the right at full height, its black wall fading into the page; tall
  screens: full bleed. The viewfinder locks on ticket B13; the card is labeled sample data. AI images removed.
- Founder: the viewfinder on an order ticket that doesn't say "chicken" didn't make sense. Replaced (branch
  feature/hero-profit-chart): the hero keeps the real photo; on scroll the headline steps aside, the photo settles and
  dims, and a 12-week chart builds bar by bar over the dark side: each week's sales split into food cost (blue; weeks
  over 30% lighter blue) and what was kept, a counter of "kept after food cost · before labor & rent", notes at week 6
  (chicken up 10.8%) and week 8 (flagged, re-priced), and a hover tooltip per week. One axis, legend, illustrative
  caption. Without motion the hero is photo + headline only.

## 2026-12-20 — Website in Spanish, French and Simplified Chinese (branch feature/site-i18n)
- Language button (globe + code) in every page's header and mobile menu; plain links, same page in the other
  language; hreflang tags and a multilingual sitemap. Translated sites at /es, /fr, /zh (12 pages each); Terms and
  Privacy stay English (marked "(en inglés)" etc.).
- tools/i18n.mjs: extracts every sentence (inline markup masked as numbered markers), checks translations (missing,
  markers, {placeholders}, every number/price, untranslated text; "same": true for words identical by design) and
  builds the pages by swapping text only (test proves English-as-translation reproduces the pages). Script strings
  wrapped in mvT() → <lang>/strings.js. CI now runs the site tests and fails if translated pages are stale.
- Process: one translator per language with a shared glossary (i18n/GUIDE.md), an independent reviewer per language
  (zh 24, es 38, fr 89 fixes), then a blind back-translation of 116 high-risk sentences per language compared with the
  English (1 meaning error fixed: zh "tens of thousands" → "thousands"; ~20 strength nuances fixed, e.g. fr "carte"
  → "carte bancaire" since "carte" also means menu, "review" vs "needs adjustment", break-even vs profitable).
- Found and fixed: the self-hosted Bricolage font file was the latin-ext subset (no é/ñ/À/’); replaced with the latin
  subset (78 KB, founder approved). Language button shrinks to its globe under 480 px; long labels wrap.
- Checked: 1,920 links stay in-language; 300+ page loads at 360–1440 px with no overflow; script text (calculators,
  price toy, chart tooltips) translated in each language. Not yet reviewed by a native speaker: see i18n/REVIEW.md.

## 2026-12-20 — Website in nine more languages (same branch, feature/site-i18n)
- Added German, Italian, Brazilian Portuguese, Russian, Hindi, Vietnamese, Thai, Japanese and Swahili: /de /it /pt /ru
  /hi /vi /th /ja /sw (12 pages each, 13 languages in the menu). Vietnamese and latin-ext subsets of Bricolage added
  (founder approved the downloads); Hindi/Thai/Japanese/Russian use system fonts via :lang() with no tight tracking and
  taller line height. Per-language 404 redirects in both netlify.toml files.
- Same process per language: translator with the guide (each chose and reported its glossary first), independent
  reviewer (27–53 fixes each: payment-card wording, English app screen names in brackets, "review" not "must change",
  break-even vs "pays for itself", Japanese 有給 = paid leave, Swahili "if" → "when", German "sneaks in" → "out"), blind
  back-translation of the 116 high-risk sentences, comparison with the English and fixes. Recurring catch across
  languages: "Payroll + food cost savings" read as adding food cost itself (fixed in sw, it, vi, hi).
- Checked: all 13 languages valid in the checker; site tests pass; 160 pages / 12,140 internal links resolve; layout
  checked at 360/375/414/768/1280 px. Native-speaker spot checks still recommended (i18n/REVIEW.md).

## 2026-12-20 — Arabic, Greek, Amharic and Hebrew (same branch, feature/site-i18n)
- Added /ar /el /am /he (17 languages in the menu). Arabic and Hebrew pages get dir="rtl" (RTL set in tools/i18n.mjs).
  Side-specific CSS (margin/padding/border left-right, text-align) converted to logical start/end properties so layouts
  mirror; drawn shapes (check marks, viewfinder corners) stay physical. RTL overrides: honeypot field moved off the
  right edge (it made every RTL page scroll sideways), slider fill, card strip slide direction, row-marker shadows,
  link arrows. English layouts re-checked unchanged after the conversion.
- Fonts: system fonts via :lang() for Greek, Arabic, Amharic (Ethiopic) and Hebrew. No downloads.
- tools/i18n.mjs build accepts languages (`build ar he`) to preview some languages; a plain build still checks all.
- Same process: translator, reviewer (ar 24, el 22, he 77, am 32 fixes), blind back-translation of the 116 high-risk
  sentences and comparison (ar: "major distributors" narrowed the claim → fixed; he: "weekly" attached to the wrong
  word in the break-even formula → fixed; el: no problems).

## 2026-12-20 — Event invoices (branch feature/event-invoices, migration 0038)
Founder request: an invoice maker for private events, catering and buyouts that don't go through the POS.
- **Events** tab (owners/managers only, next to Sales; chefs/employees can't see it or any customer details or
  amounts — same rule as Sales). List with Draft / Sent / Overdue / Paid / Void filters, search (customer, company,
  event, number, email), totals (waiting to be paid, overdue, event sales this month), Download CSV, invoice settings
  (number prefix, contact line, how-to-pay note, default payment terms).
- Editor: customer (name, company, email, phone, billing address), event name/date/guests/location, invoice number
  (next number per restaurant, editable; prefix in settings), issue/due date with quick terms; lines with description,
  category (food / bar drinks / not sales), quantity or **per guest** (price × guest count), price, taxable; quick-add
  per-person menu / bar package / room fee; discount ($ or %), service charge %, tax on the service charge (optional),
  sales tax % on ticked lines, gratuity ($ or %); notes and terms for the customer; live totals.
- Buttons: Save draft / Save changes, Preview, Print / Save as PDF (clean printed page with the restaurant name,
  location and address; app menus hidden; PAID/VOID stamp), Duplicate, Mark as sent, Record payment (amount, date,
  cash/check/card/transfer/other, deposit or payment, reference; partial payments), Mark paid (records the balance),
  remove a payment entered by mistake (kept in history), Void (reason required; final; never deleted), Delete draft
  (drafts only, marked not deleted). **Email:** the app's Postmark sending only sends MiseView's own mail to MiseView
  users (no per-restaurant sender, no customer bounce handling, no abuse limits), so MiseView does **not** send
  invoices. "Email from my mail app" opens a pre-filled message in the person's own email (mailto); they attach the
  PDF. No online card payment (would need Stripe Connect; not built, not claimed).
- Money: totals math in `app/src/core/events.ts` (pure, decimal.js, cents half-up; discount spread over lines by
  largest remainder so line nets add up exactly). The server recalculates on every save; the browser's numbers are
  only a preview. Stored as Postgres numeric via `dbNum()`.
- **Sales rule (decision, Claude's default; founder may change): counted on the event date once issued (sent or
  paid), not when paid.** Reasons: the food for an event is bought that week, so food cost % only makes sense with the
  event's sales in the same week; counting on payment would move sales to whatever week the check cleared (often after
  that week is frozen) and make deposits look like sales. Drafts never count; voiding takes it out.
  Lines post to `sales_imports`/`sales_lines` as `source = 'event'` (one import per invoice, one line per category,
  item key `event:<id>:<category>`, fixed `sales_lines.category`), so Sales, Spending (`sales_by_month`), Weekly P&L
  (`sales_by_item`), the Overview and the weekly recap read them like POS sales. Service charge and room fees / gift
  cards / merch → "not sales"; tax and gratuity are never sales. Event food counts in food sales (food cost % stays
  food purchases ÷ food sales) but isn't "unmatched" (no per-dish recipe cost). P&L shows "includes $X from event
  invoices". **No double counting:** POS syncs (`replace_pos_day`, `drop_pos_days`) and file imports now only replace
  POS days, never event sales; event sales can't be deleted from the Sales page. If a restaurant also rings an event
  through its POS, it shouldn't invoice the same items here (said on the page).
- **Frozen weeks:** an event that lands in a finished week never rewrites it. Every post/change/void is logged in
  `event_sales_changes` (by day and location, so voids and moved events count too) and `latestDataChange` reads it,
  so the week shows "new data" and the owner chooses Recalculate (existing audited path). The editor says so after save.
- Database (migration `20261220000038_event_invoices.sql`): `event_invoices`, `event_invoice_lines`,
  `event_invoice_payments`, `event_invoice_settings`, `event_sales_changes`; all `org_id` + RLS via `can_manage()`
  (`has_org_role` owner/manager); explicit revokes for older default grants; void invoices locked by trigger; no hard
  deletes; payment amounts fixed once recorded; invoice counter only via `next_event_invoice_number`;
  `post_event_sales` (security definer, checks the caller is owner/manager of that restaurant);
  `save_event_invoice_lines` (all-or-nothing, caller's own access).
- Tests: 12 engine tests (`core/events.test.ts`: hand-checked totals, allocation to the cent, statuses, input
  parsing, P&L categories); 11 DB tests (`supabase/tests/events.test.mjs`: roles, cross-tenant, posting by
  category, re-post never doubles, POS/file never remove event sales, void final + changes logged, no hard deletes,
  numbering, anon). Full suites: app vitest 245/245; DB 118/118 in both default and `MISEVIEW_DB_DEFAULTS=legacy`.
- Production build (`npm run build`) OK.
- Staging: migration 0038 applied 2026-12-20 (founder approved). Checked in the browser (this branch on
  127.0.0.1:3002, synthetic manager login on the sample restaurant): new invoice with per-guest dinner, bar package,
  room fee, $150 discount, 20% service, 8.875% tax, $200 gratuity → total $4,813.94 (same as the hand-checked test);
  saved as EV-0001; $1,000 check deposit; marked sent; $500.50 card payment → "Partly paid", balance $3,313.44;
  printable invoice; list totals; Weekly P&L week of Dec 7 showed "includes $4,320.00 from event invoices"; voiding
  then showed that frozen week as having new data (not rewritten). Fixed during the check: oversized "tax the service
  charge" checkbox; one-time "Draft saved" banner now clears after the next action; payment form resets.
- Cleanup: test invoice, its sales rows, change log, settings row, the P&L week and weekly recap my visit created
  (both contained only the synthetic event), and the test login were deleted. Lesson for future browser checks:
  viewing the Overview / P&L stores recap and frozen-week snapshots, so remove those too when cleaning up test data.
- Not checked: the browser's actual print dialog (print CSS hides the app's menus; checked on screen only); chef /
  employee view in the browser (covered by page role checks and DB tests).

## 2026-12-23 — Korean, Tagalog and Ukrainian (branch feature/site-i18n)
- Added /ko /tl /uk (20 languages in the menu). Translated, reviewed and back-translated on 2026-12-22 (see
  i18n/REVIEW.md); that work had stopped before the languages were registered in tools/i18n.mjs. Finished now:
  registered (LANGS, HTML_LANG, CODE, "in English" labels), 404 redirects in both netlify.toml files, system fonts
  for Korean (Apple SD Gothic Neo / Malgun Gothic) and Ukrainian Cyrillic; Tagalog keeps Bricolage (Latin letters).
- Checked: all 19 translations valid; site tests pass; 244 pages / 21,845 links resolve; ko/tl/uk layouts clean at
  360/375/414/768/1280 px; the two-column language menu still fits on screen with 20 languages.

## 2026-12-23 — Simpler homepage motion (founder: "overwhelming", drops frames on iOS)
- Nothing on the homepage is pinned to the screen or tied to the scroll position any more. The six scroll-driven
  scenes now sit in normal page flow and each plays its short animation once (1.6 s, on a timer) when its top passes
  70% of the screen; reduced motion shows the finished states. Per scroll frame the page now only updates the reading
  bar and the chapter highlight (before: six scenes' layout reads, SVG redraws and a scaled full-screen photo).
- Hero is a still photo with the headline; the 12-week profit chart moved to its own section right below it and its
  bars grow once. Magnetic buttons removed. Blur behind the headers removed (costly on iPhones), backgrounds made opaque.
- Phone page height 27,926 → 20,737 px. Fixed two older layout bugs found on the way: the invoice card had a fixed
  300 px width (overlapped the item list at mid widths) and the "6/6 lines read" counter's number was label-sized.
- Not checked on a real iPhone (desktop browser runs both versions smoothly).
- Champagne accent #D9A441 (founder) on the dark homepage sections only: section labels, the highlighted words of the
  "walks out the back door" line, the over-30% weeks in the chart, price-rise labels and the "Watch" state in the
  chicken-price toy. Blue stays the action color (buttons, links). Contrast on the dark background ≈ 8.6:1.

## 2026-12-23 — New color palette (website and dashboard)
- Founder palette: blue #2675FF, cool black #090B10, warm black #100C09, off-white #F4F1EA, lavender #EEEAF4, orange #FF8026.
- Applied by exact color swaps (navy → cool black, white page background → off-white, light greys → lavender/warm,
  amber warnings → orange, champagne accent → orange). The homepage hero photo keeps its warm black.
- Accessibility: palette blue on off-white is 3.7:1, below the 4.5:1 text minimum, so blue *text* on light backgrounds
  uses #1A5FDB (5.0:1); orange text on light backgrounds uses #A8480A (5.2–5.8:1). Buttons keep #2675FF.
- Found and fixed: ko/tl/uk were missing from the language list in tools/i18n.mjs (their pages existed, but a full
  build skipped them). Now registered; site tests 35/35, linkcheck 244 pages 0 problems; app tsc clean, vitest 245/245.
- No green (founder, same day): "good" states (on-target food cost, savings, done/OK badges, credits) are palette blue
  (#1A5FDB text, #2675FF fills, #7FAEFF on dark). Spending chart: "Left after food cost" line is charcoal #24262C so it
  stays distinct from the blue Food sales line. The Google sign-in logo keeps Google's own colors.

## 2026-12-23 — Dark palette (replaces the earlier palette the same day)
- Founder palette: Obsidian Black #05060A (background), Electric Blue #0066FF (brand/buttons), Neon Teal #00E6B8
  (success/growth), Slate Gray #1F2937 (cards/panels), Cool Silver #A1AEBF (secondary text), White (text), Royal Purple
  #7C3AED (special accents). Website and dashboard are now fully dark.
- Contrast: #0066FF and #7C3AED are below 4.5:1 as small text on dark, so text uses tints #5C9BFF and #A78BFA; buttons
  and fills use the exact colors (white on #0066FF 4.8:1). Warnings/errors keep amber/red (no warning color in the palette).
- Purple marks the AI Advisor nav icon and the homepage highlights (section labels, key words, over-30% weeks).
- Kept light on purpose: invoice-paper mockups on the site, the printable event invoice, and the weekly recap email.
- Automated contrast scan: 16 English site pages and all 16 dashboard pages pass (fixed the footer labels and the
  flag-count badge). Site tests 35/35, linkcheck 0 problems; app tsc clean, vitest 245/245.
- Solid colors only (founder: gradients "look AI generated"): removed every visible gradient, glow, fade and the
  ledger-line patterns on the website and dashboard (sidebar, page headers, sign-in, hero, pricing, chart area fill,
  skeletons now pulse instead of shimmer, blurred backdrops). The hero photo has a flat dark tint so the headline stays
  readable on phones. Only hard-stop tricks that draw solid shapes remain (slider fill, select arrows, +/- icons).
- Accent: founder prefers champagne #D9A441 over Royal Purple. Champagne now marks the homepage highlights (section
  labels, key words, over-30% weeks, price rises, "Watch" dishes) and the AI Advisor icon. 9.0:1 on Obsidian, 6.5:1 on Slate.
- "Where profit leaks" cards (founder: "look really empty"): each card now shows a small illustrative example (rising
  chicken price, flat menu price vs rising plate cost, an invoice typed by hand, a spreadsheet last touched 01/2025, a
  guessed "$3.??" plate cost, an unknown last price, a near-midnight clock at 1.5×, and the fix: "$2.35 · Recipe costs
  updated"). Four across on desktop, two on tablets, one on phones; cards rise in one after another. Labels reuse
  existing translated strings, so all 20 languages needed no new translation; RTL keeps "old → new" prices left-to-right.
  Marked "Illustrative interface with sample data."
- The fix card now matches the others (dark card, blue outline, teal label) and its example shows what its copy says: Cost $2.35, Margin 75.8%, "Review price →" (all existing translated labels).
- Removed "A card is required to start" (founder) from the homepage, pricing, FAQ, signup page and the FAQ search data,
  in all 20 languages (each translation edited by removing exactly that sentence or clause; validator passes). The site
  does not say a card is *not* needed. The app's billing page still states the charge date before the card is entered.
- "In the app today" section (founder: hard to read): it still had the old cream background behind white text. Now Obsidian with Slate tiles, teal "Available now" badges, champagne label; all text ≥ 4.5:1.
- Website buttons (founder: fix them, 2026-12-26): every Get Started / Log In went straight to app.miseview.com, which
  isn't hosted yet (dead link). Buttons now link to /signup and /login (/<lang>/signup on translated pages); the redirect
  rules in both netlify.toml files send them, temporarily (302), to the contact form with "Request a demo" / "Support"
  picked, in the visitor's language. AT LAUNCH: change those rules' targets to the app (LAUNCH_CHECKLIST step 12). Scanner
  limit message now says miseview.com/signup in all languages. The FAQ's "open app.miseview.com in Safari" stays (true at launch).
## 2026-12-03 — Password: change it from Account & data (founder asked for forgot/reset)
- "Forgot your password?" (login → email link → /reset-password) already existed; tested end to end on staging with a
  synthetic login: reset link signs in, mismatched confirmation is refused, new password works, old one is rejected.
- New: Account & data → Password. Change password needs the current one (checked with a throwaway sign-in that never
  touches the session; Supabase's sign-in rate limits apply), then signs out other devices. "Email me a reset link"
  sends the same reset email; Google-only logins see "Email me a link to set a password" instead.
  Tested on staging: wrong current password refused, correct one changes it (old rejected, new works), still signed in.
  The email button wasn't clicked (it would send to a fake address); it uses the same call as the forgot page.
- Small known gap: after a reset, a restaurant without access lands on Billing, where the "password updated" note
  isn't shown.

## 2026-12-26 — pre-launch fixes (branch feature/prelaunch-fixes)
- Unknown is never 0%: a week with sales but no approved invoices shows food cost "—" and "No invoices" (P&L list,
  Overview), and the Monday recap says food cost isn't known yet (no bought-vs-used claim; subject without a %). Saved
  weeks are read through `lib/pnl/read.ts` (display only, stored numbers unchanged).
- Menu average food cost counts only fully costed items (unpriced items cost $0 and dragged it to 0.0%); a $0 item shows "—".
- "Nothing is estimated" removed from Overview, Setup and Spending: some figures are estimates (marked "Estimated").
- Site calculator: "1 day" (was "1 days"), added in all 19 languages.
- Change password (branch feature/password-change) merged in and retested on staging with a synthetic login: wrong
  current password and mismatch refused; change works; old password rejected, new accepted; other sessions signed out.
  Fixed: the Account page said "You log in with Google" when the user lookup failed.
- `LAUNCH_DAY_TESTS.md`: the launch-day test script (36 steps, go/no-go), linked from LAUNCH_CHECKLIST step 12.

## 2026-12-26 — Supplier credits (/credits) — new feature, same branch
Founder chose this as the stand-out feature: MiseView finds billing problems on approved invoices, writes the credit
request, and watches later invoices for the credit. MiseView never emails suppliers; the restaurant sends it.
- Finds (last 90 days, `core/claims.ts findProblems`): quiet price rises (same item/pack, stable 2 orders, then up >2%
  and ≥$1), lines that don't add up, invoice totals above their lines, possible double charges. Owners can also mark
  items short or damaged from the invoice page. Amounts are always recomputed on the server.
- Flow: Worth checking → Write the credit request (one email per supplier, Copy / Open in my email) → I sent it →
  Waiting (follow-up email drafted at 14+ days) → credit found on a later credit invoice (exact amount, same supplier;
  owner confirms) or typed in (partial allowed) → Recovered. "Not an error", "Take out", "They won't credit it" keep
  history (status dismissed, Bring back); claims are never hard-deleted.
- DB: `supplier_claims` (039), `credit_line_id` (040), delete revoked (041: older Supabase default grants allowed
  owners to delete). `suppliers.claims_email`. All applied to staging.
- Tests: DB 123/123 in both default modes (5 new claims tests), app vitest 260/260 (12 new), tsc + eslint clean,
  site 35/35. End to end on staging with a throwaway synthetic restaurant (deleted afterwards): 5 planted problems all
  found ($79); not-an-error, request email, I sent it, found $13 credit confirmed, $4 of $6 typed in, short delivery
  added from the invoice page — Recovered showed $17.00.
- Not done: the website doesn't mention this yet (add only after launch testing); no Overview card yet.

## 2026-12-26 — Website: product tour (/tour)
Founder asked for a "try it" page showing what the software will look like, with fake invoices, scroll animations and
arrows pointing out the best parts, minimal and classy.
- New `site/public/tour.html` + `tour.css` + `tour.js`: five recreated app screens (invoice, menu, weekly recap, supplier
  credits, advisor) for a sample restaurant ("Harbor Street Kitchen"), in the app's own palette, fonts and menu icons.
  Each screen gets numbered gold callouts with thin lines to short notes; on scroll the screen rises, rows appear, dots pop
  and lines draw. Reduced-motion visitors get everything static. Phones: the screen scales to fit (sidebar hidden) and the
  notes list sits underneath. The `<ol class="notes">` is the real, translated text; the drawn callouts are decorative.
- App screens stay English (`translate="no"`; the app is English); the notes around them are translated (19 languages).
- Sample math is consistent (e.g. $94 / 40 lb = $2.35/lb; $11,180 / $38,420 = 29.1%). Labeled as sample/fictional twice.
- "Try It" in the homepage menu now opens /tour; footer "Product tour" link on every page; link under the chicken slider.
- Shows Supplier credits, which is built and tested on staging (same branch) but not live yet, like the rest of the app.
- Same day, founder: "get rid of the live invoice scanner and replace it with a little demo of the actual dashboard".
  The dashboard demo now IS `/demo` (old links keep working; `/tour` 301s to it). Removed: scanner page code
  (`demo.js`, `scanner.js`), its server function (`site/netlify/server/`, the only server code on the site), its test,
  the `@anthropic-ai/sdk` / `@netlify/server` packages, scanner strings, and every "free scanner" mention (menus, footers,
  FAQ, pricing, product, about, security, privacy, terms). The site no longer calls any AI service or needs any env var.
  The `scanner_quota`/`scanner_spend` tables stay in the database (applied migration; unused now).
  Legal drafts on `legal-drafts` should drop their scanner sections too before they replace privacy/terms.

### 2026-12-26 — Dashboard demo rebuilt as one live, animated dashboard
- /demo is now a single pinned recreation of the dashboard (sample restaurant) that switches page as visitors scroll the
  five chapters: invoice scanned line by line, menu re-costing live after a price change, recap bars growing, supplier
  credits being found, the advisor typing its answer. Gold focus corners and a caption glide between each page's
  highlights (captions are the translated chapter notes, so every language gets them).
- Files: `site/public/dash.css`, `site/public/dash.js`, generator `site/tools/demo-build.mjs` (old tour.css/tour.js removed).
- Performance: only transform/opacity animate; measured 718 frames over a 12 s scroll through every chapter, slowest
  frame 17.6 ms (no dropped frames at 60 fps). Scenes pause off screen. Reduced-motion visitors see final states; without
  JavaScript the five screens are shown stacked.
- Checked: desktop 1440, laptop 998, phone 375, Hebrew (RTL). Site tests 22/22.

### 2026-12-26 — Housekeeping
- Deleted the temporary synthetic staging login (viewer-…@example.test, manager on the sample restaurant); verified gone,
  local credentials file removed. The sample restaurant itself is kept.
- Legal drafts (`legal-drafts` branch, 0b4c3ee): scanner paragraph and mentions removed from the draft Privacy Policy
  and Terms. When published, the draft text must be moved onto the current page design (header/footer are from Dec 1).
- Monday recap email: wording on the site kept. Postmark is already required before anyone can sign up (confirmation
  email), so every real customer gets the recap. LAUNCH_CHECKLIST step 6 now says so; step 11 lists the old website
  settings to delete on Netlify.

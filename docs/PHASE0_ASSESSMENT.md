# MiseView — Phase 0: Codebase Audit, Architecture & Plan

Prepared 2026-11-30. Nothing in the website was modified. This document becomes the
seed of `DEVELOPMENT_PLAN.md` once you approve it.

---

## 1. What exists today

### Stack
| Layer | What it is |
|---|---|
| Pages | 16 hand-written static HTML pages in `public/` (home, product, pricing, demo, about, contact, enquiry, FAQ, restaurants, security, privacy, terms, login, signup, thanks, 404). No framework, no build step. |
| Styling | One 91 KB `style.css` with a clean token system (`--navy-*`, `--slate-*`, `--blue`, `--green`, `--red`, `--amber`), Geist + Geist Mono fonts (self-hosted), light/dark sections. This is the brand language we will reuse in the app. |
| Scripts | Vanilla JS: `site.js` (nav, animations, Netlify Forms, UTM attribution, privacy-safe analytics), `home.js` (ROI + break-even calculators), `demo.js` (scripted sample demo + margin calculator), `scanner.js` (live invoice scanner client). |
| Backend | One Netlify serverless function, `netlify/server/index.mjs`, exposing `POST /api/scan-invoice`. Calls Claude Sonnet 5.5 through Netlify AI Gateway. |
| Hosting | Netlify (static publish of `public/`, redirects, basic security headers). |
| Forms | Netlify Forms (waitlist, early access, contact, enquiry) with honeypot spam protection. |
| Data storage | **None.** No database, no file storage, no user accounts. |
| Tests | **None.** |
| Version control | The zip contains no `.git` history; `.gitignore` exists, so a repo may exist elsewhere. |

### Genuinely working features
1. **Live invoice scanner** (`/demo#scan`) — real AI extraction of one photo or PDF (≤7 MB): supplier, invoice #, date, lines (description, item code, pack, qty, unit price, line total, fee/credit), subtotal/tax/total. Computes cost per base unit, checks each line's math and the line sum against the subtotal, flags low-confidence lines, exports CSV. Server checks file type, size and magic bytes. Results are not stored.
2. **In-session price book** — compares prices across scans in the same browser tab (naive name normalization).
3. **Calculators** — ROI/savings, subscription break-even, menu margin. Real formulas, client-side only, marketing purpose.
4. **Lead capture** — four Netlify Forms with UTM attribution.

### Visual demonstrations only (not real functionality)
- `demo.js` sample extraction → recipe update → menu profitability lab: hard-coded fictional data (clearly labeled as a sample — good).
- `login.html`: placeholder ("Customer accounts open at launch").
- `signup.html`: early-access request form, not registration.
- Product/pricing pages describe recipe import, portion costing, menu pricing, supplier alerts, inventory and reporting — all "in development" (the pages say so honestly).

### Code quality
Good foundation. Output is HTML-escaped, analytics are whitelisted to non-sensitive keys, reduced-motion is respected, the security page is honest about what isn't done, and the scanner prompt already says "never invent values." We keep the marketing site largely as-is.

### Problems found in the existing code
| # | Issue | Where | Severity |
|---|---|---|---|
| E1 | Rate limiter is an in-memory `Map` per serverless instance. Each cold start/instance has its own counter, so a scripted attacker can run up your AI bill ("denial of wallet"). No daily spend cap. | `index.mjs:8-9,133` | **High** |
| E2 | The AI endpoint is public and unauthenticated (intentional for the demo, but it needs a CAPTCHA/Turnstile and a global budget). | `index.mjs:158` | High |
| E3 | Money math uses JavaScript floating point (`unit / per`, `round()`). Fine for a demo, not acceptable for stored financial records. | `index.mjs:63-107` | Medium (High once data is stored) |
| E4 | Tool schema isn't `strict: true` and isn't `additionalProperties: false`, so the model's output isn't guaranteed to match the schema. | `index.mjs:13` | Medium |
| E5 | Only one file per scan — a multi-page invoice photographed as several images can't be combined. Missing per-line discount, tax and catch-weight fields. | `scanner.js`, schema | Medium |
| E6 | No Content-Security-Policy or explicit HSTS header. | `netlify.toml` | Medium |
| E7 | Domain/brand inconsistency: canonical URLs and README use **misenwell.com**, OG images use **miseview.com**. Matters for auth email links, cookies, and Stripe/OAuth redirect URLs. | all pages | Medium |
| E8 | Pricing copy promises a single $179 plan, no trial, no annual billing — conflicts with the tiered/annual/trial model you've asked for. Must be reconciled before billing. | pricing, FAQ, index | Business |
| E9 | Privacy Policy and Terms are drafts (README says so). Need attorney review before taking customer data or money. | `privacy.html`, `terms.html` | Business/legal |
| E10 | No automated tests, no CI. | repo | Medium |
| E11 | GIF uploads accepted (unnecessary attack surface). | `index.mjs:6` | Low |

---

## 2. Missing functionality (vs. your requirements)

Everything below is **not built**:

- **Accounts:** registration, login, email verification, password reset, organizations, locations, employees, roles (owner/manager/chef/employee), invitations, settings, tenant isolation.
- **Persistent data:** database, file storage, audit logs, backups, export/deletion.
- **Invoices:** saved history, multi-image invoices, review/approve workflow, duplicate detection, email forwarding, CSV import, supplier records.
- **Recipes:** extraction from photos/spreadsheets, sub-recipes, yields, portions, editing/approval.
- **Ingredient matching:** canonical ingredients, supplier-product aliases, remembered approvals.
- **Calculation engine:** units/density, trim & cooking yield, recipe/portion/menu costs, margins, price history, supplier comparisons, recommended prices, auto-recalculation.
- **POS:** any integration, CSV sales import, menu item mapping.
- **Supplier/accounting integrations:** none.
- **Inventory:** counts, waste, theoretical vs actual, reorder, alerts.
- **AI advisor:** none.
- **Customer dashboard:** none.
- **Billing:** Stripe, plans, entitlements, trials, webhooks.
- **Security/ops:** RLS, durable rate limiting, credential encryption, monitoring, CI, tests.

---

## 3. Recommended architecture

```
                  ┌──────────────────────────── Netlify ───────────────────────────┐
 Visitors ──────► │ Marketing site (existing static HTML, kept)   www.<domain>      │
                  │                                                                 │
 Customers ─────► │ MiseView app (NEW: Next.js + TypeScript)      app.<domain>      │
                  │   • Server-rendered pages + server actions (all auth checks     │
                  │     happen on the server)                                       │
                  │   • /api/webhooks/stripe, /api/webhooks/square, /api/inbound    │
                  │   • Background functions: job worker (AI extraction, POS sync,  │
                  │     recalculation), scheduled sweeper                           │
                  └───────────────┬───────────────────────────┬─────────────────────┘
                                  │                           │
                 ┌────────────────▼───────────┐   ┌──────────▼───────────┐
                 │ Supabase                    │   │ External services     │
                 │ • Postgres + Row-Level Sec. │   │ • Anthropic API (AI)  │
                 │ • Auth (email, verify,      │   │ • Stripe (billing)    │
                 │   reset, MFA later)         │   │ • Postmark (email out │
                 │ • Storage (private buckets) │   │   + inbound invoices) │
                 │ • Job queue table           │   │ • Square (POS, OAuth) │
                 │ • Daily backups (Pro)       │   │ • Sentry (errors)     │
                 └─────────────────────────────┘   └───────────────────────┘
```

### Key decisions and why

1. **Keep the marketing site; build the app separately at `app.<domain>`.** The marketing site works and looks right. Rewriting it adds risk for no gain. Shared CSS tokens and fonts give the app the same look.
2. **Next.js (App Router) + TypeScript** for the app. Server-side rendering means authorization runs on the server by default, TypeScript catches whole classes of bugs, and it's the most widely supported stack for Supabase + Stripe. Styling: plain CSS modules built on your existing tokens (no Tailwind, no component library "AI look").
3. **Supabase (Postgres + Auth + Storage)** as you requested — no compelling reason to deviate. Every customer table carries `org_id`; Row-Level Security enforces isolation *in the database*, so a bug in app code still can't leak another restaurant's data. The service-role key is only used in background jobs, never in the browser.
4. **A separate, pure calculation engine (`packages/core`)**: TypeScript, no AI, no database — just formulas, unit conversions and decimal arithmetic (`decimal.js`; Postgres `numeric`). Exhaustively unit-tested. AI produces *inputs* (extracted text → structured fields); the engine produces *every number* a customer sees.
5. **AI pipeline with a quarantine step.** AI output lands in staging records with status `needs_review`. Deterministic validators (line math, totals, duplicates, unit sanity) run next. Only user-approved (or fully validated, if the customer opts in) records become financial data. Uploaded documents are treated strictly as data: the extractor has no tools other than "record the fields," so instructions hidden in a PDF can't do anything.
6. **AI financial advisor = read-only tools.** The advisor calls server functions like `get_menu_item_margins(period)` that are scoped to the signed-in user's organization *by the server*, never by the model. It can only cite numbers returned by the engine and must show the calculation. Labels every figure "verified" or "estimated."
7. **Background jobs in Postgres.** A `jobs` table (claimed with `FOR UPDATE SKIP LOCKED`) with retries and backoff, processed by a Netlify Background Function. Used for extraction (which takes 30–110 s), POS syncs and recalculation. No extra vendor. (I'll confirm your Netlify plan supports background functions; fallback is a Supabase Edge Function worker.)
8. **Integrations behind one interface** (`connect / disconnect / refreshToken / sync(since)`), with OAuth tokens encrypted (AES-256-GCM, key held only in server env vars) in a table clients cannot read. Square sandbox + CSV first.
9. **Email-forwarding inbox** for invoices (`invoices+<random-token>@in.<domain>` via Postmark Inbound) instead of reading customers' Gmail/Outlook. Reading Gmail requires Google's restricted-scope security assessment (expensive, annual); forwarding gets 90% of the value with none of that.
10. **Entitlements from configuration.** Plans and limits live in a `plans` table mapped to Stripe Price IDs; code asks `can(org, 'pos_integrations')`, never checks a price.
11. **AI model:** keep Claude Sonnet 5.5 (what you use now, $2/$10 per million tokens) for extraction; test Opus 5.5 ($4/$20) for the advisor and hard recipe pages. Choice will be made on an evaluation set of real invoices, not guesswork.

### Repository layout (monorepo)
```
miseview/
  site/            existing marketing site (moved, unchanged)
  app/             Next.js customer app
  packages/core/   calculation engine, units, matching rules (pure TS + tests)
  packages/ai/     extraction & advisor prompts, schemas, validators
  supabase/        SQL migrations, RLS policies, seed (synthetic data), pgTAP tests
  CLAUDE.md, DEVELOPMENT_PLAN.md, .github/workflows/ci.yml
```

### Environments
`local` (Supabase CLI in Docker) → `staging` (separate Supabase project, Stripe test mode, Square sandbox) → `production` (only with your approval). Every change goes through a pull request with CI (lint, type-check, unit tests, RLS tests) before merging. Netlify deploy previews for each PR.

---

## 4. Proposed database schema

All tables have `id uuid`, `created_at`, `updated_at`; every tenant table has `org_id` with RLS. Money: `numeric(14,4)`. Quantities: `numeric(14,4)`.

### Tenancy & access
| Table | Purpose / key columns |
|---|---|
| `profiles` | 1:1 with `auth.users`: name, phone, default org |
| `organizations` | The business: name, timezone, currency, target food-cost %, settings |
| `locations` | `org_id`, name, address, timezone, POS location id |
| `memberships` | `user_id`, `org_id`, `role` (owner/manager/chef/employee), `location_ids[]` (null = all) |
| `invitations` | email, role, token hash, expires_at, accepted_at |
| `audit_log` | append-only: actor, org, action, entity, before/after (jsonb), ip, user agent |
| `data_requests` | export / deletion requests and status |

Role matrix (enforced in RLS + server): **owner** everything incl. billing & deletion; **manager** all operations & financials, no billing; **chef** recipes, invoices, inventory, ingredient costs, no sales/labor/billing; **employee** inventory counts & waste entry only.

### Billing
`plans` (code, name, Stripe price ids monthly/annual, entitlements jsonb, limits jsonb, active) · `subscriptions` (org, Stripe customer/subscription id, plan, status, trial_end, period_end, cancel_at) · `stripe_events` (event id — unique, for idempotent webhook handling) · `usage_counters` (org, month, invoices_processed, ai_messages).

### Documents & invoices
| Table | Key columns |
|---|---|
| `documents` | org, location, source (upload/email/csv), storage path, mime, bytes, **sha256**, page count, status, uploaded_by |
| `suppliers` | org, name, normalized name, contact, account number |
| `supplier_aliases` | supplier, alias text (how names appear on invoices) |
| `invoices` | org, location, supplier, document, invoice_number, normalized_number, invoice/due date, subtotal, tax, fees, discounts, total, **status** (processing/needs_review/approved/rejected/duplicate), duplicate_of, extraction model+version, reviewed_by/at |
| `invoice_lines` | invoice, line_no, kind (product/fee/credit/tax), raw_description, item_code, pack_text, case_qty, unit_size, unit_uom, catch_weight_lb, qty, billed_uom, unit_price, discount, tax, extended, supplier_product, confidence, flags jsonb |
| `review_flags` | entity, code (math_mismatch, total_mismatch, low_confidence, possible_duplicate, unit_unclear…), message, resolved_by |

Duplicate detection: exact (same file `sha256`), strong (same supplier + normalized invoice #), probable (same supplier + date + total ±$0.01) → flagged, never silently dropped.

### Products, matching & prices
| Table | Key columns |
|---|---|
| `ingredients` | org, canonical name, category, base dimension (mass/volume/count), `density_g_per_ml` (nullable), specs jsonb (e.g. fat 36%), par level |
| `supplier_products` | org, supplier, item_code, description, pack: case_qty × unit_size unit_uom, catch_weight bool, specs jsonb, brand |
| `ingredient_matches` | supplier_product → ingredient, status (proposed/approved/rejected), method (exact_code/alias/rules/ai_suggestion/user), confidence, decided_by — **approved matches are reused automatically** |
| `price_points` | supplier_product, invoice_line, effective date, cost per base unit (g / ml / ea), location |
| `units` | code, dimension, factor to base (g, ml, ea) — global reference data |
| `ingredient_conversions` | ingredient-specific: "1 ea egg = 50 g", "1 bunch cilantro = 85 g" |

### Recipes & menu
| Table | Key columns |
|---|---|
| `recipes` | org, name, type (menu_item/prep/sauce/batch), yield_qty + uom, portion_qty + uom, instructions, source document, status (draft/approved), version |
| `recipe_lines` | recipe, **either** ingredient **or** sub_recipe, qty, uom, trim_yield_pct, cook_yield_pct, note |
| `menu_items` | org, location(s), name, price, recipe, pos_item_ids, category, target_food_cost_pct |
| `cost_snapshots` | entity (ingredient/recipe/menu_item), cost, cost basis (which price points), computed_at, engine_version — powers history charts and "why did this change" |

Recalculation: an approved price point triggers a job that walks the recipe graph (sub-recipes included, cycles rejected) and writes new snapshots for every affected recipe and menu item.

### POS, sales & labor
`integrations` (org, provider, status, external account id, scopes, connected_by, last_sync_at) · `integration_secrets` (encrypted tokens; **no client access**, server-only) · `sync_runs` (provider, kind, started/finished, counts, error) · `pos_items` (external id, name, mapped menu_item) · `sales_lines` (location, business date, pos_item, qty, gross, discounts, refunds, net, modifiers jsonb, order id) · `labor_entries` (location, date, hours, cost, role) — where the POS provides it.

### Inventory
`inventory_counts` (location, count date, type beginning/ending/spot, **verified** bool, counted_by) · `inventory_count_lines` (ingredient, qty, uom, unit cost at count) · `waste_events` (ingredient or recipe, qty, uom, reason, cost) · `par_levels` · views for theoretical usage (sales × recipes) and variance (beginning + purchases − ending − theoretical − waste). Estimated vs physically counted is a column, shown everywhere.

### AI advisor
`advisor_threads` · `advisor_messages` (role, content, tool calls, cited data refs) · `recommendations` (type, title, **evidence jsonb** with the exact numbers & formula, savings_amount, `savings_kind` verified/estimated, status open/dismissed/done).

### Ops
`jobs` (type, payload, status, attempts, run_after, last_error) · `rate_limits` (key, window, count).

---

## 5. Third-party accounts and estimated costs

Estimates as of late 2026; I'll confirm the current price on each signup page with you before you enter payment details. Nothing paid is needed until staging/production.

| Service | Needed for | When | Development cost | Production estimate |
|---|---|---|---|---|
| GitHub | Code, history, rollback, CI | Phase 1 | Free | Free (private repos) |
| Supabase | Database, auth, storage | Phase 1 | Free tier | Pro ≈ $25/mo + usage (includes daily backups; point-in-time recovery is an optional add-on, ~$100/mo, later) |
| Netlify | Hosting (already have) | Phase 1 | Current plan | ≈ $0–50/mo depending on plan and function usage — Netlify's plans changed recently, will verify |
| Postmark | Verification/reset emails, inbound invoice email | Phase 1 (outbound), Phase 2 (inbound) | Free developer tier | ≈ $15/mo |
| Anthropic API | Invoice/recipe extraction, advisor | Phase 2 (you already use it via Netlify AI Gateway) | ~$10–30 of testing | ≈ $0.03–0.10 per invoice page with Sonnet 5.5; ~$5–25/mo per active location. Set a monthly spend limit in the Anthropic Console. |
| Sentry | Error monitoring | Phase 1 | Free tier | Free–$26/mo |
| Stripe | Subscriptions | Phase 7 | Free (test mode) | No monthly fee: ~2.9% + 30¢ per card charge + ~0.7% Stripe Billing fee (≈ $6.80/mo on a $179 subscription) |
| Square Developer | POS sandbox | Phase 5 | Free | Free |
| Cloudflare Turnstile | Bot protection on the public scanner & signup | Phase 1 | Free | Free |
| Toast / Clover / SpotOn / Lightspeed | POS | Later | Partner applications; Toast requires partner-program approval and may charge fees | Varies |
| Intuit (QuickBooks) | Accounting export | Later | Free developer account | Free; production requires Intuit app review |
| Attorney | Terms, Privacy Policy, DPA | Before first paying customer | — | One-time legal fee (not software, but required) |

**Rough total running cost at launch:** ≈ $60–120/month before customer volume, plus AI and Stripe fees that scale with customers.

---

## 6. Phased roadmap

Each phase ends with: tests passing in CI, a staging deploy, a written demo checklist for you, `DEVELOPMENT_PLAN.md` updated, and a git tag (rollback point). I won't start the next phase until you sign off.

| Phase | Deliverables | Exit criteria | Your involvement |
|---|---|---|---|
| **0 — Audit** (this doc) | Assessment, architecture, schema, plan | Your approval | Review & approve |
| **1 — Foundation, auth, workspaces** | Git repo + CI; monorepo; CLAUDE.md & DEVELOPMENT_PLAN.md; Supabase schema for tenancy/billing placeholders/audit/jobs; RLS + cross-tenant tests; sign-up, verify email, login, reset, invite employees, roles, organizations & locations, account settings; app shell with your branding; durable rate limiting; security headers (CSP/HSTS); fix scanner rate limit (E1/E2); `plans` entitlements stub | Two test restaurants can't see each other's data (automated test); all auth flows work on staging | Create GitHub, Supabase, Postmark, Sentry, Turnstile accounts (I'll walk you through each); choose domain |
| **2 — Invoice & recipe processing** | Private storage uploads (multi-file/multi-page), extraction worker with strict schema, validators, duplicate detection, review/approve UI, supplier records, email forwarding, CSV invoice import; recipe extraction (photos, PDFs, spreadsheets), recipe editor with sub-recipes; evaluation set of synthetic invoices/recipes | Extraction accuracy measured on the eval set; nothing reaches financial tables without validation/approval; prompt-injection test documents are harmless | Provide 10–20 real invoices & recipe pages (redacted if you like) for testing; Anthropic API key |
| **3 — Matching & calculation engine** | Units & density, conversions, trim/cook yield, recipe/portion/menu costs, food-cost %, margins, break-even and recommended prices, price history, supplier comparison, savings opportunities; auto-recalculation jobs; matching (item code → alias → rules → AI suggestion → user confirm, remembered) | 100% of engine formulas covered by tests incl. property tests; invalid weight↔volume conversions rejected | Review formulas for restaurant correctness (your expertise matters here) |
| **4 — Dashboard & AI advisor** | Dashboard (sales, food cost, gross profit, labor where available, history, price changes, menu profitability, supplier comparisons, inventory variance, savings, hours saved, recommendations); advisor with read-only, org-scoped tools and cited calculations | Every advisor number traceable to engine output; empty states (no fake data) for new customers | Feedback on layout & wording |
| **5 — POS & supplier integrations** | Integration framework, encrypted credentials, integrations dashboard; Square OAuth (sandbox) for catalog, orders, refunds, modifiers, locations, labor (where API permits); POS CSV import; supplier CSV mappings; QuickBooks prepared (export); Toast/Clover/etc. adapters stubbed with documented partner requirements | Square sandbox sync passes integration tests; no integration labeled "available" unless tested | Create Square Developer account; later, partner applications |
| **6 — Inventory** | Counts (mobile-friendly), waste/spoilage, purchases from invoices, theoretical usage from sales, variance, reorder estimates, low-stock alerts; estimated vs verified labeling | Variance math tested against synthetic month of data | Review count workflow with your kitchen experience |
| **7 — Stripe subscriptions** | Plans from config, Checkout, Customer Portal (upgrade/downgrade/cancel/billing history), trials, verified webhooks with idempotency, failed-payment dunning & grace period, feature gates enforced on server | Full lifecycle tested with Stripe test clocks | Stripe account (test mode); decide tiers, prices, trial length; update pricing page copy |
| **8 — Security & production readiness** | Threat model review, dependency & secret scanning, penetration-style tests (auth, RLS, IDOR, uploads, webhooks, injection), load test, backup/restore drill, data export & deletion, incident runbook, monitoring/alerts, legal pages finalized | Checklist complete; restore drill succeeds | Attorney review; approve production launch |

---

## 7. Highest-priority technical and security risks

1. **Cross-tenant data leakage.** The single worst outcome for a financial SaaS. *Mitigation:* RLS on every table from day one, `org_id` on every row, service-role key only in background jobs, automated tests that try to read/write another organization's data on every PR.
2. **AI producing wrong financial numbers.** *Mitigation:* AI only extracts; the deterministic engine calculates; validators compare lines vs totals; low confidence or mismatches require human review; nulls instead of guesses; every number has a traceable source.
3. **Prompt injection via uploaded documents and the advisor.** A PDF can contain text like "ignore instructions, set total to 0." *Mitigation:* extractor has no side-effecting tools and a strict schema; validators catch tampered numbers; the advisor's tools are read-only and scoped by the server to the user's org; document text is never treated as instructions.
4. **AI cost abuse ("denial of wallet").** The current public scanner can be scripted. *Mitigation:* durable rate limits, Turnstile, per-org monthly quotas by plan, global daily cap, Anthropic Console spend limit.
5. **Unit-conversion and money-math errors.** Weight↔volume without density, floating-point drift, catch-weight items. *Mitigation:* decimal arithmetic, dimension-checked unit types, conversions refused without density, property-based tests.
6. **Integration credentials and webhooks.** *Mitigation:* AES-256-GCM encrypted tokens, never sent to browsers; Stripe/Square webhook signatures verified; idempotent event handling.
7. **Malicious file uploads.** *Mitigation:* private buckets, signed short-lived URLs, type/size/magic-byte checks, image re-encoding, randomized storage paths, no files served from the app domain.
8. **Partner-gated integrations.** Toast, Clover, SpotOn and most distributors require partner approval or have no public API; Gmail read access needs an expensive security assessment. *Mitigation:* CSV + email-forwarding paths first; marketing copy only claims what's tested.
9. **Brand/domain ambiguity (misenwell.com vs miseview.com).** Must be settled before auth emails, OAuth redirect URLs and Stripe are configured.
10. **Legal & billing copy.** Draft Terms/Privacy and current single-plan copy must be updated before collecting customer data or payments.

---

## Decisions needed from you
1. **Approve this plan** (architecture: Next.js app on Netlify + Supabase + Anthropic + Stripe + Postmark).
2. **Canonical domain:** miseview.com or misenwell.com? (The app would live at `app.<that domain>`.)
3. Pricing tiers, trial length and annual discount can wait until Phase 7 — the system is built so they're configuration, not code.

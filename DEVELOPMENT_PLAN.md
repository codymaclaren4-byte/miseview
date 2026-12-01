# MiseView — Development Plan

Last updated: 2026-11-30 · Current phase: **1 — Foundation, auth, workspaces**
Target: **functional private beta by 2026-12-07**.

## Decisions (approved by founder, 2026-11-30)
- Architecture from `docs/PHASE0_ASSESSMENT.md`: static marketing site kept; Next.js app; Supabase (Postgres, Auth, Storage, RLS); Netlify hosting; Anthropic for AI; Stripe (test mode first); Postmark for email.
- Domains: marketing **miseview.com**, app **app.miseview.com**. All misenwell.com references replaced.
- Pricing: one plan, **$179 / location / month**, stored in `public.plans` (configurable). No other tiers.
- Deferred until the core works: advanced inventory, POS/supplier/accounting API integrations (CSV sales import is in scope).
- Staging environment before production; no production deploys without founder approval.

## Beta scope, in priority order
| # | Feature | Status |
|---|---|---|
| 1 | Secure registration & authentication (verify email, reset password) | Built; login/logout/redirects tested in browser. Email links untested (need real inbox) |
| 2 | Restaurant workspaces (orgs, locations, roles, invitations) | DB done + tested on staging; onboarding + team list built. Invite UI next |
| 3 | Persistent AI invoice scanning & storage | Built + tested on staging with mocked AI; **live AI run pending API key** |
| 4 | AI recipe scanning & storage | Not started |
| 5 | Automatic ingredient matching | Not started |
| 6 | Automatic recipe & menu costing | Not started |
| 7 | Historical ingredient pricing | Not started |
| 8 | Menu profitability analysis | Not started |
| 9 | Financial intelligence dashboard | Not started |
| 10 | AI financial advisor | Not started |
| 11 | CSV sales imports | Not started |
| 12 | Stripe subscription infrastructure (test mode) | Plans table only |

### Schedule to beta (realistic)
| Day | Work |
|---|---|
| Dec 1 | Git + GitHub, baseline commit, Supabase staging linked, migrations applied, RLS tests, app scaffold, sign-up/login/verify/reset, onboarding (create restaurant), team invites |
| Dec 2 | Invoice upload (multi-page), private storage, extraction worker, validators, duplicate detection, review & approve screen |
| Dec 3 | Calculation engine (units, density, yields, costs) with tests; recipe scanning + recipe editor (sub-recipes) |
| Dec 4 | Ingredient matching (remembered approvals), automatic recosting, price history |
| Dec 5 | Menu items & profitability, CSV sales import, dashboard |
| Dec 6 | AI advisor (read-only tools, cited numbers); Stripe test-mode checkout/portal/webhooks |
| Dec 7 | End-to-end test pass on staging, fixes, beta invitations |

Honest risk: items 10–12 are the most likely to slip. Beta accounts run on subscription status `beta` (free), so the beta does not depend on Stripe. Security and calculation accuracy will not be cut to make the date.

## Completed
- 2026-11-30 Phase 0 audit and plan (`docs/PHASE0_ASSESSMENT.md`).
- 2026-11-30 Monorepo layout: `site/` (marketing), `supabase/`, docs.
- 2026-11-30 Replaced misenwell.com with miseview.com across the marketing site (19 files).
- 2026-11-30 Public scanner hardening (`site/netlify/server/index.mjs`, migration `..._public_scanner_limits.sql`):
  persistent per-visitor limits (5/hour, 15/day), global daily scan cap (300) and dollar budget ($15/day, from real token usage),
  fail-closed if limits can't be checked, kill switch, origin check, strict tool schema, stricter base64 validation,
  GIF removed, prompt-injection instruction, optional Cloudflare Turnstile.
- 2026-11-30 Marketing site security headers: CSP (hash-based), HSTS, COOP.
- 2026-11-30 Foundation migration: profiles, organizations, locations, memberships (owner/manager/chef/employee),
  invitations (hashed tokens), audit log (triggers), plans ($179/location), subscriptions; RLS on all tables;
  `create_organization`, `accept_invitation` RPCs; last-owner protection.

- 2026-11-30 Git installed; local repository with baseline commit (original site) and Phase 1 commit.
- 2026-11-30 Database tests (`supabase/tests`, PGlite): 27 tests for tenant isolation, roles, invitations,
  audit log, last-owner rule, org limit, scanner quotas/budget. Verified the harness detects disabled RLS.
- 2026-11-30 Offline scanner tests (`site/tests`): 13 tests (fail-closed, limits, origin, upload checks,
  strict schema request shape, refusal handling, output sanitizing, cost recording).
  **Bug found and fixed:** unset limit variables were read as 0 (scans would be recorded at $0 and all
  limits would read 0); blank values now fall back to defaults.

## In progress / next
- [x] 2026-11-30 Private GitHub repo `codymaclaren4-byte/miseview` created; `main` pushed (commits use the GitHub noreply address).
- [x] 2026-11-30 Supabase staging project `miseview-staging` (ref `hgtvtyyaluwgdvzaxylo`) linked; migrations 1–3 applied;
  staging smoke test passes (isolation, RPCs, anon refused, scanner RPC server-only).
  **Bug found on real Supabase:** new projects don't grant table privileges to `service_role` by default
  (local harness had assumed they did). Fixed by migration `..._service_role_grants.sql`; local tests now
  run under both grant styles.
- [x] 2026-11-30 App scaffold (`app/`, Next.js 16, React 19, @supabase/ssr): sign-up, login, logout, forgot/reset
  password, email-link handlers (`/auth/callback` code exchange, `/auth/confirm` token-hash), session-refresh proxy,
  onboarding (create restaurant via RPC), app shell, Overview (no fabricated numbers), Team list.
  Security headers, open-redirect guard on `next`, POST-only logout, no keys in browser bundle (verified).
  Browser-tested on localhost against staging with a synthetic user (deleted after).
- [x] 2026-12-01 Invoices (priority 3): migration `20261202000001_invoices.sql` (suppliers, invoices, invoice_files,
  invoice_lines, ai_usage, private `invoices` storage bucket with path-scoped RLS, approve RPC, monthly allowance from
  plan entitlements x active locations). Purchasing data visible to owner/manager/chef only.
  Flow: browser uploads directly to private storage → server verifies files (signature, size, PDF page count, SHA-256
  duplicate check) → background extraction with Claude (structured outputs; numbers as printed strings; prompt-injection
  rule) → decimal engine checks line math, subtotal/total, pack sizes, future dates, duplicate supplier+number →
  review screen (edit header/lines, flags recomputed, edits marked) → approval locks it.
  Calculation engine `app/src/core` (decimal.js): exact unit conversions, unit cost from pack size, invoice checks.
- [x] 2026-12-01 Founder's first real invoice (bakery, torn + highlighted photo) "failed": cause was the missing API key,
  not the photo; the message wrongly suggested a bad photo. Fixed: configuration errors now say reading isn't switched
  on and the file is saved. Also: photos are auto-rotated (EXIF) and scaled to 1568 px before reading (sharp);
  prompt now handles pack sizes written in descriptions ("CASE OF 60"), damaged/highlighted paper, marks next to numbers.
- [x] 2026-12-01 Live AI verified: synthetic invoice transcribed exactly (5 products + fee, no flags) and prompt-injection
  line ignored (`RUN_LIVE_AI=1`); founder's real torn/highlighted bakery photo read correctly (supplier, #, date,
  both lines, totals; pack from description -> $0.85/ea and $0.95/ea; dot not read as a digit). ~3 cents/page on Opus 5.5.
  Note: the env var had been typed in lowercase; Windows tolerated it, Linux (Netlify) would not. Fixed.
- [x] 2026-12-01 Invoice history (migration `20261202000002_invoice_history.sql`): line categories (AI-suggested,
  editable), reading queue (max 3 concurrent per instance, retry with back-off on busy/timeouts, stale recovery,
  kicked after upload and while pages are open), bulk upload (one file per invoice, up to 100, or pages of one invoice),
  invoice list by invoice date with month/undated/status filters and batch progress, missing-date flag (never guessed),
  add/delete lines, reopen approved invoices (owner/manager, audited), people's line changes audited.
  Spending history page: monthly totals from approved, dated invoices (invoice totals; un-itemized tax kept visible as
  its own row so categories add up), by category and supplier; unreviewed/undated/failed shown as "not included yet".
- [ ] P&L: add sales (CSV import, priority 11) to show food/beverage cost % per month. Labor/overheads not in scope yet.
- [ ] Bulk uploads that fail mid-way leave invoices in 'uploading' (hidden). Add cleanup of stale 'uploading' rows/files.
- [ ] Processing runs via Next.js `after()`. Before deploying, confirm it completes on Netlify (or move it to a
  Netlify background function + retry of stuck `queued`/`processing` invoices).
- [ ] Team invitations UI + invite emails (needs Postmark; see below).
- [ ] Postmark SMTP in Supabase. **Until then Supabase's built-in email only delivers to members of the
  Supabase organization (the founder's address) and a few per hour**, so other people can't sign up yet.
- [ ] Switch Supabase email templates to `/auth/confirm?token_hash=...` links so confirmation works when the
  email is opened on a different device (current default links need the same browser).
- [ ] CSP for the app (needs nonce setup in Next.js); currently other security headers only.
- [ ] **Rotate the staging secret key before beta** (it was pasted in chat on 2026-11-30): Supabase → API Keys →
  create a new secret key, put it in `app/.env.local` and Netlify, delete the old one.
- [ ] Scaffold `app/` and `packages/core`; CI on GitHub Actions.

## Not yet verified (must test before deploy)
- Scanner against the live Claude API (strict schema accepted, real invoice extraction) on a deploy preview.
- CSP must be checked in a browser on a deploy preview (forms, scanner, calculators, analytics off).
- Invitations and audit-log reads have local tests only; the staging smoke test covers isolation, RPCs and grants.

## Known limitations / bugs
- A user who is the sole owner of an organization cannot delete their account until the organization is deleted
  or ownership is transferred (by design). The account-deletion flow (Phase 8) must handle this.
- Audit-log rows from a deleted organization are kept with `org_id = null`; the data-deletion procedure (Phase 8) must purge them.
- Public scanner still uses floating-point display math (demo only; customer data will use the decimal engine).

## External setup status
| Service | Status | Notes |
|---|---|---|
| GitHub | Done | Private repo `codymaclaren4-byte/miseview` |
| Supabase | Staging live | `miseview-staging` (ref `hgtvtyyaluwgdvzaxylo`), free tier, migrations 1–3 applied |
| Netlify | Existing | Need: base directory `site`, env vars for scanner; new site for app |
| Anthropic | Key in `app/.env.local` (verified working) | Key in `app/.env.local` as ANTHROPIC_API_KEY; monthly spend limit set in console. Model: claude-opus-5-5 (INVOICE_MODEL to change) |
| Postmark | Pending (Dec 1–2) | Auth emails need custom SMTP before beta |
| Stripe | Pending (Dec 6) | Test mode only |

## Test results
| Date | Suite | Command | Result |
|---|---|---|---|
| 2026-11-30 | Database (RLS, roles, invitations, scanner quotas) | `cd supabase/tests; npm test` | 27/27 pass |
| 2026-11-30 | Public scanner (offline, mocked APIs) | `cd site; npm test` | 13/13 pass (after fixing blank-env bug) |
| 2026-11-30 | Database, both grant styles | `npm run db:test` (+ `MISEVIEW_DB_DEFAULTS=legacy`) | 29/29 pass |
| 2026-12-01 | Database incl. history (line add/delete, reopen, audit, spending math), both grant styles | `npm run db:test` | 44/44 pass |
| 2026-12-01 | Staging pipeline incl. busy-retry, bulk concurrency ≤3, spending RPC isolation | `cd app; npm run test:staging` | 10/10 pass |
| 2026-12-01 | Live AI on synthetic invoices (exact lines, injection ignored) | `RUN_LIVE_AI=1 npx vitest run --config vitest.staging.config.mts test/live-extraction.int.test.ts` | 2/2 pass |
| 2026-12-01 | Browser: spending page (11 months synthetic, Nov hand-checked = $2,612), filters, bulk upload of 3 → read by AI | manual | pass |
| 2026-12-01 | Database incl. invoices/storage RLS, both grant styles | `npm run db:test` | 39/39 pass |
| 2026-12-01 | Calculation engine (decimal parsing, units, unit cost, invoice checks) | `cd app; npm test` | 35/35 pass |
| 2026-12-01 | Invoice pipeline on staging, mocked AI (storage RLS, file checks, flags, edit/recheck, duplicate, approval lock) | `cd app; npm run test:staging` | 7/7 pass; live AI tests skipped (no key yet) |
| 2026-12-01 | Invoice UI in browser (localhost → staging) | upload (drag-drop), failed-read screen, review with flags + unit costs, edit line, flags recomputed, acknowledge + approve, locked after approval | pass |
| 2026-11-30 | App build, lint, typecheck | `cd app; npm run build; npm run lint` | pass |
| 2026-11-30 | App manual browser test (localhost → staging) | signup validation, bad/good login, `next` redirect, onboarding, overview, team, mobile layout, logout, protected routes | pass |
| 2026-11-30 | Staging Supabase smoke (real API, synthetic users, auto-cleanup) | `npm run db:smoke:staging` | 9/9 pass (after service_role grant fix) |

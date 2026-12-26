# MiseView — project conventions

MiseView is restaurant financial intelligence SaaS: invoices and recipes in, accurate food costs and menu profitability out.
Founder has limited coding experience: explain external setup step by step, never ask them to do programming work.

## Layout
- `site/` — marketing site (static HTML, Netlify, miseview.com). Preserve design and copy; change only what's asked.
- `app/` — customer application (Next.js + TypeScript, app.miseview.com).
- `app/src/core/` — deterministic calculation engine (decimal parsing, units, invoice checks, costs). Pure TypeScript,
  no I/O, no AI, decimal.js only. Lives inside the app until a second consumer needs it (then move to `packages/core`).
- `app/src/lib/invoices/` — upload rules, AI extraction (`extract.ts`, structured outputs), processing pipeline (`process.ts`).
- `app/src/lib/costing/context.ts` — loads ingredients, recipes, menu and **prices as of a date** for the engine.
- `app/src/lib/pnl/` — weekly P&L compute + freeze. **Finished weeks are frozen snapshots** (`pnl_weeks`); never
  recompute them implicitly. Only `recalculateWeek` (explicit, audited) may overwrite one.
- `app/src/lib/recipes/`, `app/src/lib/advisor/` — AI recipe import queue; advisor read-only tools.
- Menu items are built from parts: each owns a hidden recipe with `is_plate = true` (saved only via `save_menu_item`).
  Plates never appear in recipe lists/pickers and can't be sub-recipes. Marinades/breading are `ingredient_addons`
  (batches of a prep recipe per X of an ingredient), charged by the engine wherever that ingredient is used.
- Fryer oil: `core/fryer.ts` (pure math + flags) and `lib/equipment/oil.ts` (data for an 8-week window), wired into
  `loadCosting` so menu/P&L costs include oil per fried order. PostgREST joins from `recipe_lines` to `recipes` must
  name the FK (`recipes!recipe_lines_recipe_id_fkey`): there are two, and an ambiguous join silently returns nothing.
- `app/src/lib/ai/allowance.ts` — AI spend: reserve before a call (`reserveAi`/`reserveHelper`), settle after (`settleAi`).
- Lists from Supabase are capped at 1,000 rows per request: page with `fetchAll`/`fetchAllData` (`lib/supabase/paging.ts`)
  and a stable `.order()`.
- Food cost % is over **food sales** (bar drinks and gift cards/merch excluded; `sales_category`). Inventory counts
  adjust it on view (`core/inventory.ts`) and never rewrite frozen weeks.
- Before deleting an ingredient/recipe, check `lib/costing/dependents.ts` (FK cascades would silently drop marinades,
  weekly usage and fryer oil). Recipe/menu amounts go through `normalizeAmount` (fractions allowed).
- POS connections (`lib/pos/`): tokens only in `pos_tokens`, sealed with `POS_TOKEN_KEY` (`seal.ts`); never send them
  to the browser or logs. Synced sales are `sales_imports.source = 'square'`, one per location per day; a file import
  for the same day wins. Square shapes are pure-tested in `core/pos.ts`; menu import in `core/menu-import.ts`.
  Toast: customer's Standard API key (sealed JSON in `pos_tokens`), hosts limited by `toastHost`; selection price reading
  is inferred from check totals (`inferToastPriceMode`) and a mismatch imports nothing. POS menu items are auto-added
  (`syncMenu`) as incomplete; never re-add keys in `pos_menu_seen`; never add items marked not_sales.
  Sync work must fit serverless limits: chunked + time budget (`syncOrg({ budgetMs })`); `/api/cron/` is public in the
  proxy and checks `CRON_SECRET` itself.
- Billing access is enforced on the server: `requireWorkspace` sends a restaurant without access (`my_org_access`) to
  /billing except for `OPEN_WITHOUT_ACCESS` paths (the proxy passes the path in `x-mv-path`). Free trial: once per
  restaurant, person (`profiles.trial_used_at`) and card (`trial_cards`). Beta discount only via /admin/beta.
- Server-side writes with the service role must first verify access with the user's client (RLS) or role checks.
  Any SQL function the server calls must be granted to `service_role` explicitly (no default grants).
- Weekly recap (`core/recap.ts` math, `lib/recap/` load/email/send): stored per finished week in `weekly_recaps`; the
  Overview card and Monday email show the same recap. Deterministic text only (no AI). Opt-out per person.
- Supplier credits (`core/claims.ts` detection + email drafts, `lib/claims/load.ts`, `/credits`): claims in `supplier_claims`,
  never hard-deleted (status dismissed). Amounts are recomputed on the server; MiseView never emails suppliers itself.
- Stock going out (`stock_out`, `/invoices/out`): product sold or moved out, valued by `stock_out_valued()` at the latest
  approved price on or before its date and taken off food purchases in the P&L, Spending and the recap. Never hard-deleted
  (`deleted_at`). Anything that sums food purchases must subtract it (`core/stockout.ts splitStockOut`).
- `app/test/` — staging integration tests (`npm run test:staging`; live AI only with `RUN_LIVE_AI=1`).
- `supabase/migrations/` — the only way the database schema changes. Never edit an applied migration; add a new one.
- `supabase/tests/` — RLS / tenant isolation tests.
- `DEVELOPMENT_PLAN.md` — status, decisions, bugs, test results. Update it at the end of every work session.

## Non-negotiable rules
1. **Tenant isolation.** Every tenant table has `org_id`, RLS enabled, and policies using `public.has_org_role()`. Add cross-tenant tests for every new table.
2. **Server-side authorization.** Never trust the browser. Privileged writes go through server code or `SECURITY DEFINER` functions with `set search_path = ''` and explicit `auth.uid()` checks.
3. **Secrets.** Service-role/secret keys, Anthropic, Stripe and provider tokens live only in server env vars (Netlify) or local `.env.local` (gitignored). Never in client bundles, never committed, never logged. Browser code may only use `NEXT_PUBLIC_SUPABASE_URL` and the publishable key.
4. **Financial accuracy.** AI extracts; it never calculates customer-facing numbers. All money/quantity math uses `app/src/core` with decimal arithmetic (Postgres `numeric`, never JS floats for stored values). Write numerics with `dbNum()` (exact strings); read them through `parseAmount()`/`numStr()`. Keep numeric columns ≤ 15 significant digits (PostgREST returns JSON numbers) or select them `::text`. Never invent missing values — store null and flag for review. Weight↔volume conversion requires an ingredient density.
5. **AI safety.** Uploaded documents are untrusted data. Extraction uses strict tool schemas and has no side-effecting tools. AI output lands as `needs_review` until validated. The advisor's tools are read-only and scoped by the server to the caller's org.
6. **No fabricated data** in customer views. Synthetic data only in seeds/tests, clearly marked.
7. **Honest claims.** Don't label an integration or feature available until it's implemented and tested.
8. **Pricing is configuration** (`public.plans`). One plan today: $179/location/month.
9. **Spending safeguards** on every AI entry point: per-org/per-visitor quotas and fail-closed checks.

## Workflow
- Small commits on feature branches; PRs into `main`; CI must pass. Tag the end of each phase (`phase-1-complete`).
- Staging first (separate Supabase project, Stripe test mode). Production changes only with the founder's approval.
- Tests: Vitest for TypeScript; RLS tests run against migrations. Add tests with every feature.
- Migrations named `YYYYMMDDHHMMSS_description.sql`.

## Style
- TypeScript strict mode. Validate all input with zod at server boundaries.
- UI matches miseview.com (founder request, 2026-12-01): dark theme (founder palette, 2026-12-23): Obsidian #05060A background, Electric Blue
  #0066FF buttons, Neon Teal #00E6B8 success/growth, Slate #1F2937 cards, Cool Silver #A1AEBF secondary text, white text,
  Champagne #D9A441 special accents (AI Advisor, homepage highlights; chosen over Royal Purple). Text tint for contrast: blue #5C9BFF. Tokens are the "Dark palette" block at the end of `globals.css` and `site/public/style.css`. Solid colors only: no gradients, glows or blur (founder, 2026-12-23). Motion is limited to
  hover lifts and press feedback: nothing may delay content (founder: clicks must feel instant). `(app)/loading.tsx`
  shows a skeleton the moment a tab is clicked; never make a page wait on background work (use `after()`).
- Errors shown to users are plain-language; details go to server logs (no secrets or customer financial data in logs).

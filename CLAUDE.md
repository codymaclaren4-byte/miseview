# MiseView — project conventions

MiseView is restaurant financial intelligence SaaS: invoices and recipes in, accurate food costs and menu profitability out.
Founder has limited coding experience: explain external setup step by step, never ask them to do programming work.

## Layout
- `site/` — marketing site (static HTML, Netlify, miseview.com). Preserve design and copy; change only what's asked.
- `app/` — customer application (Next.js + TypeScript, app.miseview.com).
- `packages/core/` — deterministic calculation engine (units, costs, margins). Pure TypeScript, no I/O, no AI.
- `supabase/migrations/` — the only way the database schema changes. Never edit an applied migration; add a new one.
- `supabase/tests/` — RLS / tenant isolation tests.
- `DEVELOPMENT_PLAN.md` — status, decisions, bugs, test results. Update it at the end of every work session.

## Non-negotiable rules
1. **Tenant isolation.** Every tenant table has `org_id`, RLS enabled, and policies using `public.has_org_role()`. Add cross-tenant tests for every new table.
2. **Server-side authorization.** Never trust the browser. Privileged writes go through server code or `SECURITY DEFINER` functions with `set search_path = ''` and explicit `auth.uid()` checks.
3. **Secrets.** Service-role/secret keys, Anthropic, Stripe and provider tokens live only in server env vars (Netlify) or local `.env.local` (gitignored). Never in client bundles, never committed, never logged. Browser code may only use `NEXT_PUBLIC_SUPABASE_URL` and the publishable key.
4. **Financial accuracy.** AI extracts; it never calculates customer-facing numbers. All money/quantity math uses `packages/core` with decimal arithmetic (Postgres `numeric`, never JS floats for stored values). Never invent missing values — store null and flag for review. Weight↔volume conversion requires an ingredient density.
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
- UI reuses the marketing site's tokens (navy/slate/blue/green/red/amber, Geist fonts). Calm, financial, no gratuitous gradients or animation.
- Errors shown to users are plain-language; details go to server logs (no secrets or customer financial data in logs).

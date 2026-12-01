MiseView marketing site and live invoice scanner (formerly Misenwell). Restaurant financial intelligence, built by a restaurant operator.

Static pages live in public/ (plain HTML, no build step). Shared behaviour is in public/site.js (navigation, reveal animations, Netlify Forms submission with validation, UTM attribution, analytics events). public/home.js runs the homepage scroll story, feature tabs, ROI calculator and break-even calculator. public/demo.js runs the clearly labeled sample demonstration and the menu margin calculator. public/scanner.js runs the live scanner.

The invoice scanner (public/demo.html#scan) posts photos or PDFs to /api/scan-invoice, a Netlify Server in netlify/server/index.mjs that uses Anthropic (via Netlify AI Gateway or ANTHROPIC_API_KEY) to extract line items and compute prices per base unit. Uploads are checked for type, size and file signature, and never stored. Per-visitor rate limits and a global daily spending cap are stored in Supabase; if they can't be checked the scanner refuses to run.

Required Netlify environment variables for the scanner: SUPABASE_URL, SUPABASE_SECRET_KEY, SCANNER_IP_SALT (random, 32+ characters). Optional: SCANNER_ENABLED (false = off), SCANNER_DAILY_BUDGET_USD (default 15), SCANNER_GLOBAL_SCANS_PER_DAY (300), SCANNER_LIMIT_PER_HOUR (5), SCANNER_LIMIT_PER_DAY (15), TURNSTILE_SECRET_KEY, SCANNER_ALLOWED_ORIGINS.

This folder is the marketing site inside the MiseView monorepo; set the Netlify base directory to "site". The customer application lives in ../app (app.miseview.com).

Forms (Netlify Forms): waitlist (footer product updates), early-access (/signup), contact, enquiry. Each form carries hidden UTM/landing-page fields filled by site.js.

Analytics: set GA_MEASUREMENT_ID at the top of public/site.js to enable GA4. Events are also pushed to window.dataLayer. No invoice, recipe, calculator or form values are ever sent.

Not built yet: customer accounts, login, password recovery, payments, saved invoice history, recipe-book extraction, menu profitability on real data. Legal pages are drafts. MiseView has one plan at $179 per month and does not collect payment during early access. Production domain: miseview.com.

MiseView marketing site and live invoice scanner (formerly Misenwell). Restaurant financial intelligence, built by a restaurant operator.

Static pages live in public/ (plain HTML, no build step). Shared behaviour is in public/site.js (navigation, reveal animations, Netlify Forms submission with validation, UTM attribution, analytics events). public/scenes.js runs the homepage scroll scenes (pinned, scroll-driven; no scroll hijacking; finished states when motion is reduced or a scene does not fit the screen) and the chicken-price toy; public/home.css styles them. public/home.js runs the ROI and break-even calculators. public/demo.js runs the clearly labeled sample demonstration and the menu margin calculator. public/scanner.js runs the live scanner.

The invoice scanner (public/demo.html#scan) posts photos or PDFs to /api/scan-invoice, a Netlify Server in netlify/server/index.mjs that uses Anthropic (via Netlify AI Gateway or ANTHROPIC_API_KEY) to extract line items and compute prices per base unit. Uploads are checked for type, size and file signature, and never stored. Per-visitor rate limits and a global daily spending cap are stored in Supabase; if they can't be checked the scanner refuses to run.

Required Netlify environment variables for the scanner: SUPABASE_URL, SUPABASE_SECRET_KEY, SCANNER_IP_SALT (random, 32+ characters). Optional: SCANNER_ENABLED (false = off), SCANNER_DAILY_BUDGET_USD (default 15), SCANNER_GLOBAL_SCANS_PER_DAY (300), SCANNER_LIMIT_PER_HOUR (5), SCANNER_LIMIT_PER_DAY (15), TURNSTILE_SECRET_KEY, SCANNER_ALLOWED_ORIGINS.

This folder is the marketing site inside the MiseView monorepo; set the Netlify base directory to "site". The customer application lives in ../app (app.miseview.com).

Forms (Netlify Forms): waitlist (footer product updates), contact, enquiry. Each form carries hidden UTM/landing-page fields filled by site.js.

Analytics: set GA_MEASUREMENT_ID at the top of public/site.js to enable GA4. Events are also pushed to window.dataLayer. No invoice, recipe, calculator or form values are ever sent.

The customer app is live at app.miseview.com: Log In and Get Started link there, and netlify.toml redirects /login and /signup to it (login.html and signup.html are only fallbacks). Pricing: 14-day free trial (card required), then $179 per location per month or $1,948 per location per year (saves $200); sales tax added at checkout. Not built (do not claim): POS integrations beyond Square and Toast (other POS by CSV upload), accounting integrations (QuickBooks/Xero), labor costing, a native mobile app, inventory depletion from POS, ordering from suppliers. Legal pages (terms.html, privacy.html) are drafts under legal review. Production domain: miseview.com.

# Deploying the MiseView app (app.miseview.com)

Nothing here has been done yet. Each step that costs money or goes live needs the founder's OK.

## 1. Live database (Supabase, ~$25/month, founder approval)
1. Create a new Supabase project `miseview-production` on the Pro plan (same region as Netlify, e.g. US East).
2. Apply all migrations: `npx supabase link --project-ref <new ref>` then `npx supabase db push`.
3. Authentication → URL configuration: Site URL `https://app.miseview.com`; Redirect URLs `https://app.miseview.com/**`.
4. Authentication → Providers → Google: same Client ID; a NEW client secret (made in Google Cloud, pasted only there).
   In Google Cloud add `https://<new ref>.supabase.co/auth/v1/callback` and the origin `https://app.miseview.com`.
5. SMTP: Postmark (see 3). Email templates: confirmation links to `/auth/confirm?token_hash=...`.

## 2. Netlify site
1. Netlify → Add new site → Import from GitHub → `codymaclaren4-byte/miseview`. Base directory: `app`.
2. Environment variables (Site settings → Environment variables), production values only:
   | Name | Value |
   |---|---|
   | NEXT_PUBLIC_SUPABASE_URL | production project URL |
   | NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | production publishable key |
   | SUPABASE_SECRET_KEY | production secret key (secret) |
   | NEXT_PUBLIC_APP_URL | https://app.miseview.com |
   | ANTHROPIC_API_KEY | with a monthly spending limit set at Anthropic (secret) |
   | POS_TOKEN_KEY | new random 32 bytes, base64 (secret; never reuse the local one) |
   | CRON_SECRET | new random, 32+ characters (secret) |
   | STRIPE_SECRET_KEY | sandbox first; live key only after approval (secret) |
   | STRIPE_WEBHOOK_SECRET | from step 4 (secret) |
   | STRIPE_LIVE_APPROVED | `yes` only when going live with real payments |
   | SQUARE_APPLICATION_ID / SQUARE_APPLICATION_SECRET / SQUARE_ENVIRONMENT | when Square is set up |
   | POSTMARK_SERVER_TOKEN / EMAIL_FROM | invites + error alerts by email (secret token) |
   | ALERT_EMAIL | where error alerts go (the founder) |
   | ADMIN_EMAILS | founder login email(s): can open /admin/errors |
3. Functions region: set it to the same region as the Supabase project (Site configuration → Functions; Next.js
   functions can only be set in the UI). AI reading runs in the background function `ai-queue-background` (15-minute
   limit; app requests are limited to ~60 s), started after each upload and every 5 minutes by `queue-sweep`.
   Both need CRON_SECRET. Build command is `npm run build:netlify` (bundles the worker, then Next.js).
4. Domain: add `app.miseview.com` (DNS: CNAME `app` → the Netlify site address). HTTPS is automatic.

## 3. Email (Postmark)
Sender e.g. `support@miseview.com`; verify the domain (DNS records Postmark gives); put the SMTP details in
Supabase → Authentication → SMTP settings.

## 4. Stripe
1. Settings → Billing → Customer portal → Activate.
2. Developers → Webhooks → Add endpoint `https://app.miseview.com/api/stripe/webhook`, events:
   `checkout.session.completed`, `customer.subscription.*`, `invoice.paid`, `invoice.payment_failed`.
   Copy the signing secret into Netlify as STRIPE_WEBHOOK_SECRET.
3. Going live: business details + bank account in Stripe; swap to the live key; set STRIPE_LIVE_APPROVED=yes;
   the app creates the live prices and the beta coupon by itself.
4. Beta restaurants: set ADMIN_EMAILS (your email) in Netlify, then open app.miseview.com/admin/beta and mark up to
   20 restaurants BEFORE they check out. They get $100 off the annual plan every year automatically (no code to type).

## 5. After the first deploy: check
Sign up (email + Google), start a trial with a test card (sandbox), upload an invoice, the hourly POS sync runs
(Netlify → Functions → pos-sync logs), the daily billing-sync runs, Stripe webhook deliveries succeed.
Weekly recap email: needs Postmark (POSTMARK_SERVER_TOKEN + EMAIL_FROM) and CRON_SECRET. The hourly weekly-recap
function emails owners and managers on Monday from 7 a.m. in each restaurant's time zone (Tuesday catches up);
check Netlify → Functions → weekly-recap logs on the first Monday. Without Postmark it sends nothing (the recap still
shows on the Overview).

# Deploying MiseView (app.miseview.com and miseview.com)

Nothing here has been done yet. Each step that costs money or goes live needs the founder's OK. Work top to bottom;
"secret" values are pasted only into the service named, never into chat, email or the code. See `LAUNCH_CHECKLIST.md`
for the order of the whole launch.

## 1. Live database (Supabase, about $25/month)
1. Create a project `miseview-production` on the Pro plan, region US East (same region as Netlify functions).
2. Apply the database: `npx supabase link --project-ref <new ref>` then `npx supabase db push` (Claude can run this).
3. **Authentication → URL configuration**: Site URL `https://app.miseview.com`; Redirect URLs `https://app.miseview.com/**`.
4. **Authentication → Sign In / Providers → Email**: Confirm email ON; Secure email change ON; minimum password length
   10; password requirements "letters and digits"; Leaked password protection ON (Pro). These live in the dashboard:
   `db push` does not copy them.
5. **Authentication → Rate limits**: after Postmark is connected (step 3), raise "emails sent per hour" (e.g. 100) so a
   busy launch day isn't throttled.
6. **Authentication → Email templates** (paste exactly; these links work even when opened on another device):
   - Confirm signup: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/onboarding`
   - Reset password: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password`
   - Change email address: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email_change`
7. **Authentication → Providers → Google**: same Client ID as staging; a NEW client secret made in Google Cloud and
   pasted only here. In Google Cloud add the redirect `https://<new ref>.supabase.co/auth/v1/callback` and the
   JavaScript origin `https://app.miseview.com`. Then publish the Google app (section 5).
8. Optional, recommended: **Authentication → Bot and abuse protection → CAPTCHA** with Cloudflare Turnstile (free).
   Sign-in calls come from Netlify's servers, so Supabase's per-address limits can't tell visitors apart; CAPTCHA
   does. (Ask Claude to add the widget to the sign-up and log-in pages when you turn it on.)

## 2. Netlify: the app (app.miseview.com)
1. Netlify → Add new site → Import from GitHub → `codymaclaren4-byte/miseview`. **Base directory: `app`**.
   Build command and functions come from `app/netlify.toml`.
2. **Plan check**: AI reading runs in a Background Function (up to 15 minutes). Make sure your Netlify plan includes
   Background Functions; without them uploaded invoices wait forever.
3. **Environment variables** (Site configuration → Environment variables). Netlify asks two things per variable:
   - **Scopes**: leave **All scopes** (Builds, Functions, Runtime) for every variable, including the `NEXT_PUBLIC_`
     ones: the background invoice reader needs them while it runs, and fails if they're limited to Builds.
   - **Deploy contexts**: choose **Production** only (not Deploy Previews/Branch deploys), or turn Deploy Previews
     off: otherwise unreviewed code in a pull request would run against the live database and live Stripe. (Preview
     builds then stop with a "missing NEXT_PUBLIC_SUPABASE_URL" error; that's expected and harmless.)
   - Don't tick "Contains secret values" for the three `NEXT_PUBLIC_` variables: they're public by design (they're
     in every page), and Netlify's secret scanner would fail the build. If a build ever fails with "secrets
     scanning", add a variable `SECRETS_SCAN_OMIT_KEYS` = `NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,NEXT_PUBLIC_APP_URL`.
   | Name | Value |
   |---|---|
   | NEXT_PUBLIC_SUPABASE_URL | production project URL (public) |
   | NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | production publishable key (public) |
   | NEXT_PUBLIC_APP_URL | https://app.miseview.com (public) |
   | NEXT_PUBLIC_GOOGLE_SIGN_IN | leave empty (set `off` only to hide the Google button) |
   | SUPABASE_SECRET_KEY | production secret key (secret) |
   | ANTHROPIC_API_KEY | with a monthly spending limit set at console.anthropic.com first (secret) |
   | POS_TOKEN_KEY | new random 32 bytes, base64 (secret; never reuse the local one) |
   | CRON_SECRET | new random, 32+ characters (secret) |
   | EMAIL_LINK_SECRET | new random, 32+ characters (secret; keeps unsubscribe links working if keys rotate) |
   | STRIPE_SECRET_KEY | sandbox `sk_test_…` first; live key only at go-live (secret) |
   | STRIPE_WEBHOOK_SECRET | from section 6 (secret) |
   | STRIPE_LIVE_APPROVED | `yes` only when going live with real payments (a live key is ignored without it) |
   | SQUARE_APPLICATION_ID / SQUARE_APPLICATION_SECRET | from section 7 (secret) |
   | SQUARE_ENVIRONMENT | exactly `production` (or `sandbox`); anything else turns Square off |
   | POSTMARK_SERVER_TOKEN / EMAIL_FROM | section 4; EMAIL_FROM e.g. `MiseView <support@miseview.com>` |
   | ALERT_EMAIL | where error alerts go (you) |
   | ADMIN_EMAILS | your login email(s): opens /admin/errors and /admin/beta |
   Values starting `NEXT_PUBLIC_` are built into the pages: after changing one, trigger a new deploy.
   Optional AI settings (`INVOICE_MODEL` etc.) are described in `app/.env.example`; the defaults are fine.
4. **Functions region**: Site configuration → Functions → same region as Supabase (US East).
5. **Domain**: add `app.miseview.com` (DNS: CNAME `app` → the Netlify site address). HTTPS is automatic.
   Wait until https://app.miseview.com opens before testing sign-in: every sign-in and email link points to
   app.miseview.com, so testing on the `….netlify.app` address sends you to a page that doesn't exist yet.
6. **Check the background jobs** (after the first deploy): Netlify → Logs → Functions. Open `queue-sweep`,
   `pos-sync` and `billing-sync`: each should show recent runs without "not configured". Then upload one invoice in
   the app: `ai-queue-background` should show a run within a few seconds and the invoice should be read within a
   minute. If the app's logs say "Reading runs inside the request", CRON_SECRET is missing or too short.

## 3. Netlify: the marketing site (miseview.com)
1. A second Netlify site from the same repository, **Base directory: `site`** (`site/netlify.toml` sets the rest). If the
   base directory is left empty, the root `netlify.toml` points Netlify at `site` anyway (keep the two files in sync).
2. Environment variables (Production scope) for the free invoice scanner: `ANTHROPIC_API_KEY` (a separate key with its
   own small spending limit is best), `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (the production project: the scanner
   keeps its daily limits there), `SCANNER_IP_SALT` (random, 32+ characters). Leave `TURNSTILE_SECRET_KEY` unset (the
   page doesn't load the Turnstile widget yet; setting it would block every scan).
3. **Forms**: Site configuration → Forms → enable form detection, redeploy, then send one test from Contact and one
   from Enquiry and check they arrive (Forms → notifications: add your email).
4. **Domain**: add `miseview.com` and `www.miseview.com` (Netlify shows the DNS records). Log In / Get Started already
   point to app.miseview.com.

## 4. Email (Postmark)
1. Create the account and a Server; **request account approval** (until approved, Postmark only delivers to your own
   domain, so customers wouldn't get sign-up emails).
2. Sender Signatures → add the domain `miseview.com`; add the DKIM and Return-Path DNS records Postmark shows. Add a
   DMARC record if you don't have one (e.g. `_dmarc` TXT `v=DMARC1; p=none; rua=mailto:you@miseview.com`).
3. Supabase → Authentication → SMTP settings: host `smtp.postmarkapp.com`, port `587`, username and password = the
   Server API token, sender `support@miseview.com`, sender name `MiseView`.
4. Netlify (app): `POSTMARK_SERVER_TOKEN` (same token) and `EMAIL_FROM`. This turns on team invite emails, error
   alerts and the Monday recap.

## 5. Google sign-in (Google Cloud → APIs & Services → OAuth consent screen)
1. Branding: app name MiseView, support email, logo; app domain `miseview.com`; privacy policy
   `https://miseview.com/privacy`; terms `https://miseview.com/terms` (after the lawyer-reviewed versions are up).
2. Authorized domains: `miseview.com` and `supabase.co`.
3. **Publish app** (move it out of Testing). In Testing, only listed test users can sign in.
4. Delete the old client secret that was pasted in chat; use the new one in Supabase production only.

## 6. Stripe
1. Sandbox first (test key in Netlify): Settings → Billing → **Customer portal → Activate**; Developers → Webhooks →
   add endpoint `https://app.miseview.com/api/stripe/webhook` with events `checkout.session.completed`,
   `customer.subscription.*`, `invoice.paid`, `invoice.payment_failed`; copy its signing secret into
   `STRIPE_WEBHOOK_SECRET`. Do a test sign-up with card 4242 4242 4242 4242.
2. Settings → Billing → Subscriptions and emails: turn on **upcoming renewal reminders** (needed for the annual plan).
   Managed Payments is already chosen: Stripe handles sales tax as the seller of record.
3. **Going live** (real money, needs your go-ahead): business details and bank account; switch the dashboard to live
   mode and **repeat in live mode**: activate the Customer portal, create the webhook endpoint again (same URL and
   events) and copy the NEW live signing secret (test-mode settings don't carry over). Then in Netlify set the live
   `STRIPE_SECRET_KEY`, the new `STRIPE_WEBHOOK_SECRET`, `STRIPE_LIVE_APPROVED=yes`, and redeploy. The app creates the
   live prices and the beta coupon by itself.
4. Beta restaurants: with ADMIN_EMAILS set, open app.miseview.com/admin/beta and mark up to 20 restaurants BEFORE they
   check out. They get $100 off the annual plan every year automatically (no code to type).

## 7. Square (optional at launch; the app labels it Beta)
1. developer.squareup.com → create an application (free). Production credentials → `SQUARE_APPLICATION_ID` and
   `SQUARE_APPLICATION_SECRET`; OAuth → redirect URL `https://app.miseview.com/api/pos/square/callback`.
2. `SQUARE_ENVIRONMENT=production`. Test with your own Square account before telling customers.
Toast needs nothing from you: each restaurant pastes its own Toast API key in the app.

## 8. After the first deploy: check
- Sign up with email (the confirmation email arrives and its link works on your phone) and with Google.
- Start a trial with the test card; Billing shows "Trial"; Manage billing opens the Stripe portal.
- Upload an invoice photo from an iPhone; it's read within a few minutes (Netlify → Functions → ai-queue-background).
- Netlify → Functions logs: `pos-sync` hourly, `billing-sync` daily, `queue-sweep` every 5 minutes, `weekly-recap`
  hourly (it sends on Monday from 7 a.m. local time).
- Stripe → Webhooks: deliveries succeed (200).
- The GitHub "CI" check is green on `main`.

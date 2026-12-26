# MiseView launch checklist (target ~Dec 15)

The code for the app and the website is ready and tested. What's left is accounts, money and legal steps that only you
can do (they need your identity, your card or your signature). Do them roughly in this order; `DEPLOY.md` has the
click-by-click details for each technical step. Claude can run anything that's code, and walk you through any screen.

## Must do before the first paying customer
1. **Company** – form the business (e.g. an LLC) so the Terms name a legal entity, with its state and address.
2. **Terms and Privacy** – have a lawyer finish them. Drafts are on the `legal-drafts` branch (scanner sections removed 2026-12-26); the live site still has
   the old early-access versions, which say no payment is taken. They must cover the 14-day trial (card required),
   automatic renewal, monthly and annual billing, cancellation (runs to the end of the paid period, no refunds), the
   AI processing of documents, and the services that handle data (Supabase, Stripe, Anthropic, Postmark, Netlify,
   Google sign-in, Square/Toast). When they're final, tell Claude: it publishes them and bumps the version customers
   accept, so everyone agrees to the new terms.
3. **Insurance** – errors & omissions (professional liability) and cyber liability.
4. **Rotate the leaked keys** – the Google client secret pasted in chat (ends M-JQ) and the staging Supabase secret key
   pasted in chat. Make new ones; delete the old ones.
   **Make the code private**: the GitHub repository `miseview` is public, so anyone can read and copy the whole
   app. No keys are in it (checked the full history on 2026-12-03), but it's your product. GitHub → the repository →
   Settings → General → Danger Zone → Change visibility → Private. Netlify keeps deploying from it after you
   reconnect it if asked; CI keeps running (private repositories get 2,000 free CI minutes a month).
5. **Live database** – approve the Supabase Pro project (~$25/month). DEPLOY.md §1.
6. **Email** – Postmark account, request approval, verify the miseview.com domain. DEPLOY.md §4. Without this, real
   customers can't receive the sign-up confirmation email. It also sends the Monday recap email, which the website promises
   (demo page, weekly recap), so email must be working before the first customer signs up.
7. **Hosting** – create the two Netlify sites (app and marketing site), add the settings, connect the domains.
   DEPLOY.md §2–3. Check your Netlify plan includes Background Functions.
8. **Google sign-in** – fill in the consent screen and publish the app. DEPLOY.md §5.
9. **Anthropic** – set a monthly spending limit on the API keys.
10. **Stripe** – in test mode first: Customer portal, webhook, renewal reminders, and one test sign-up. Then going live:
    business details, bank account, and the same settings again in live mode. DEPLOY.md §6.
11. **Netlify Forms** – turn on form detection on the marketing site and send yourself a test message. DEPLOY.md §3.
    While there: once the scanner removal is live, delete the old website settings ANTHROPIC_API_KEY, SUPABASE_SECRET_KEY,
    SUPABASE_URL, SCANNER_IP_SALT and TURNSTILE_SECRET_KEY from the marketing site, and revoke that Anthropic key
    (DEPLOY.md step 2). The marketing site no longer needs any settings.

## Launch day
12. Work through `LAUNCH_DAY_TESTS.md` (about 2 hours, with Claude).
    **Turn the website buttons on**: ask Claude to point "Get Started" and "Log In" at the app (until then they open the
    contact form; the switch is the redirect rules in both netlify.toml files).
    Run the "after the first deploy" checks in DEPLOY.md §8 (sign-up on your phone, test card, invoice photo from your
    iPhone, scheduled jobs, Stripe webhooks).
13. Mark your beta restaurants at app.miseview.com/admin/beta before they check out (up to 20).
14. Delete the sample restaurant (Harborview Bistro) from the test database when you no longer need it (ask Claude).

## Soon after launch (not blocking)
- **Square** – create the Square developer app when a customer needs it (labelled Beta in the app). DEPLOY.md §7.
- **Toast** – with the first Toast customer, compare one day of synced sales with Toast's own sales summary.
- **Bot protection** – turn on Supabase CAPTCHA (Cloudflare Turnstile, free) if you see fake sign-ups. DEPLOY.md §1.8.
- **iPhone** – MiseView can be added to the home screen like an app; a real App Store app needs an Apple Developer
  account ($99/year) and a Mac to build it.

## Already done (no action needed)
- App: invoices, recipes, menu costing, weekly P&L, Spending (incl. week/month/year to date), POS sync, team roles,
  advisor, Monday recap email, stock sold or moved out, price insights, data export and deletion, billing with
  Stripe (trial, monthly/annual, beta discount via /admin/beta), security checks and a content security policy.
- Website: prices, trial and annual plan match the app; Log In / Get Started go to the app; feature labels are
  accurate; nothing claims features that don't exist.
- Automatic checks on GitHub (tests, type check, lint, build, database security) on every push.

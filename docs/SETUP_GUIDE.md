# MiseView setup guide (founder actions)

Never paste passwords or **secret** keys into the Claude chat. Where a secret is needed, this guide says exactly where to put it.

---

## Step 1 — Install Git and Node.js (about 5 minutes, free) — ✅ done 2026-11-30

Open the Terminal panel in the Claude app (or Windows PowerShell) and run these two commands, one at a time. Accept any Windows prompt that asks for permission.

```powershell
winget install --id Git.Git -e --source winget
```

```powershell
winget install --id OpenJS.NodeJS.LTS -e --source winget
```

**Check it worked:** each command ends with "Successfully installed". Tell Claude "installed" when both are done.

---

## Step 2 — GitHub account and private repository (about 10 minutes, free) — ✅ done 2026-11-30 (`codymaclaren4-byte/miseview`)

1. Go to **https://github.com/signup**. Enter your email, create a strong password (save it in a password manager), choose a username (for example `miseview-cody`), and complete the email verification code.
2. When asked about a plan, choose **Free**.
3. Turn on two-factor authentication (strongly recommended — this account will hold your source code):
   click your profile picture (top right) → **Settings** → **Password and authentication** → **Enable two-factor authentication** → follow the prompts with an authenticator app (Google Authenticator, 1Password, Authy). Save the recovery codes somewhere safe.
4. Keep your personal email out of the code history:
   **Settings** → **Emails** → tick **Keep my email addresses private**. GitHub then shows an address like `12345678+username@users.noreply.github.com`. Copy it.
5. Create the repository: go to **https://github.com/new**
   - Owner: your username
   - Repository name: `miseview`
   - Visibility: **Private**
   - Leave "Add a README", ".gitignore" and "license" **unticked/None** (the project already has these files)
   - Click **Create repository**.

**Send Claude:** your GitHub username and the `noreply` email address from step 4. (Neither is secret.)

The first time Claude pushes code, a "Git Credential Manager" window will open. Click **Sign in with your browser** and approve it in GitHub. You don't need to create any tokens.

**Check it worked:** https://github.com/YOUR-USERNAME/miseview shows "This repository is private" / a lock icon.

---

## Step 3 — Supabase staging project (about 10 minutes, free) — ✅ done 2026-11-30

1. Go to **https://supabase.com** → **Start your project** → **Continue with GitHub** (uses the account you just made) → **Authorize**.
2. Create an organization: Name `MiseView`, Type **Company**, Plan **Free** → **Create organization**.
3. Create the project:
   - Project name: `miseview-staging`
   - Database password: click **Generate a password**, then **copy it into your password manager now**. You'll type it once into a terminal prompt later. Never paste it into chat.
   - Region: **East US (North Virginia)** (or the region closest to your customers)
   - Leave all other options at their defaults → **Create new project**. Wait about 2 minutes until the dashboard says the project is ready.
4. Email sign-in settings: left sidebar **Authentication** → **Sign In / Providers** → **Email**:
   - **Enable Email provider**: on
   - **Confirm email**: on
   - **Minimum password length**: `10`
   - **Password requirements**: "Lowercase, uppercase letters and digits" (or the strongest option shown)
   - Click **Save**.
5. Redirect URLs: **Authentication** → **URL Configuration**:
   - Site URL: `http://localhost:3000`
   - Under Redirect URLs click **Add URL** → `http://localhost:3000/**` → **Save**.
   (We'll add the staging website address later.)
6. Find your project details: gear icon **Project Settings** → **API Keys** (also see **Data API** for the URL).
   - **Project URL** (looks like `https://abcdefghijkl.supabase.co`) — not secret.
   - **Publishable key** (starts with `sb_publishable_`) — safe for browsers, not secret.
   - **Secret key** (starts with `sb_secret_`) — **secret**. Do *not* send it to Claude. Claude will create a file called `app/.env.local` with a blank line labeled `SUPABASE_SECRET_KEY=`; you'll paste it there yourself. That file is never uploaded to GitHub.

**Send Claude:** the Project URL and the publishable key.

**Check it worked:** the project dashboard shows status "Healthy", and Table Editor is empty (Claude will create the tables).

**Cost:** $0 on the Free plan. Before real customers, we'll move production to the Pro plan (about $25/month); Claude will ask for your approval first.

---

## Step 4 — Coming next (Claude will walk you through each when needed)
- **Netlify:** set the marketing site's base directory to `site`, add scanner environment variables, create the `app.miseview.com` site.
- **Postmark:** sending verification and password-reset emails from `@miseview.com` (Supabase's built-in email is limited to a few messages per hour).
- **Anthropic API key** with a monthly spending limit for the customer app.
- **Stripe** (test mode only).

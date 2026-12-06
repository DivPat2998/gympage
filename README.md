# IRONHOUR: HIT training, meal plans and client tracking

A static site (HTML, CSS and JavaScript, no build step) with a Supabase backend:

- **Clients** sign up with email and password, save their profile (height, weight, age, sex, diet), log bodyweight and HIT workouts, and see progress charts.
- **The coach** gets `admin.html`: every client, their BMI and goal, weight change, sessions, last activity, and per-client charts.
- **Row Level Security** in the database means clients can only ever read or change their own rows. Only accounts listed in the `coaches` table can read everyone's data, and nobody can add themselves to that table from the website.

```
index.html          main site (plan, warm-up, meal plan, profile, progress)
admin.html          coach view
config.js           ← your Supabase URL + publishable key go here
css/styles.css
js/shared.js        Supabase client, chart, helpers
js/app.js           client accounts, logging, progress
js/admin.js         coach view
js/coach-chat.js    AI coach chat widget
supabase/schema.sql tables + RLS policies (run once in Supabase)
supabase/ai-coach.sql                  AI chat usage table (run once)
supabase/functions/coach-chat/index.ts Edge Function that calls Claude
netlify.toml        static deploy settings
```

---

## Setup

### 1. Create the Supabase project
1. Go to <https://supabase.com>, sign in, then **New project**.
2. Pick a name (e.g. `ironhour`) and a region close to your clients (e.g. **Mumbai**), and set a database password. Save the password somewhere safe; the website never needs it.
3. Wait for the project to finish setting up (about a minute).

### 2. Create the tables and security rules
1. In the left sidebar open **SQL Editor**, then **New query**.
2. Open `supabase/schema.sql` from this repo, copy **all** of it, paste it into the editor and click **Run**.
3. You should see *"Success. No rows returned"*.
4. Check: **Table Editor** should list `coaches`, `profiles`, `weight_logs` and `workout_logs`, with no red **"Unrestricted"** badge on any of them. That badge would mean RLS is off.

Running the file again later is safe. It only creates what's missing and replaces the policies.

### 3. Paste your keys into `config.js`
You need two values from **Project Settings** (the gear icon):

| What | Where in Supabase | Looks like | Paste into `config.js` as |
|---|---|---|---|
| Project URL | **Project Settings → Data API → Project URL** (also shown on the project home page under *Connect*) | `https://abcdefghijklmnop.supabase.co` | `SUPABASE_URL` |
| Publishable key | **Project Settings → API Keys → Publishable key**. Older projects: **API Keys → Legacy API keys → `anon` `public`** | `sb_publishable_…` (or a long `eyJ…` string) | `SUPABASE_KEY` |

```js
window.IRONHOUR_CONFIG = {
  SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
  SUPABASE_KEY: "sb_publishable_xxxxxxxxxxxxxxxx"
};
```

> ⚠️ **Never** use the **secret** key (`sb_secret_…`) or the legacy **`service_role`** key. They bypass Row Level Security and would give anyone who opens the site full access to every client's data. The publishable/anon key is designed to be public, and RLS protects the data.

Commit and push `config.js` after editing so Netlify picks it up.

### 4. Configure email sign-in
1. **Authentication → Sign In / Providers → Email**: make sure it's **enabled**. Leave **Confirm email** on, so clients must click a link in their inbox before they can log in.
2. **Authentication → URL Configuration**:
   - **Site URL**: your Netlify address, e.g. `https://ironhour.netlify.app`
   - **Redirect URLs**: add `https://ironhour.netlify.app/**`, and `http://localhost:3000/**` if you test locally.

   Without this, the confirmation and password-reset links send people to the wrong place.
3. **Email sending limits:** Supabase's built-in email sender is for testing only and has a low hourly limit. Before inviting real clients, set up your own SMTP provider (e.g. Resend, Brevo or Postmark) under **Authentication → Emails → SMTP Settings**.

### 5. Deploy on Netlify
1. <https://app.netlify.com>, then **Add new site → Import an existing project → GitHub**, and choose `DivPat2998/gympage`.
2. Leave **Build command** empty and set **Publish directory** to `.` (`netlify.toml` already sets both).
3. Click **Deploy**. Copy the site URL Netlify gives you (or set a custom one under *Site configuration → Change site name*), then put it in the Supabase **URL Configuration** from step 4.

Every `git push` to `main` redeploys automatically.

### 6. Make yourself the coach
1. On the live site, click **Log in → Sign up** and create an account with your coach email. Confirm it from your inbox.
2. In Supabase **SQL Editor**, run this with your own email:
   ```sql
   insert into public.coaches (user_id)
   select id from auth.users where email = 'your-coach-email@example.com';
   ```
   It should say *"Success. 1 row affected"*. If it says 0 rows, the email doesn't match an account; check **Authentication → Users**.
3. Reload the site. A **Coach view** link appears in the menu, or go straight to `/admin.html`.

To add another coach later, run the same insert with their email. To remove one:
`delete from public.coaches where user_id = (select id from auth.users where email = '…');`

### 7. Check the security rules (2 minutes)
1. In a private/incognito window, sign up as a test client (`client-a@…`), save a profile and log a weigh-in.
2. In another private window, sign up as a second client (`client-b@…`). Their progress section should be empty: they can't see client A's data.
3. In your normal window, open **Coach view**. You should see both clients and their logs.

---

---

## AI coach chatbot (optional)

The **💬 AI Coach** button opens a chat that answers clients' training and nutrition questions using their own saved profile, weigh-ins and workouts. It runs on Claude (model `claude-opus-5-5`) through a **Supabase Edge Function**. That function holds the Anthropic API key on Supabase's servers, so the key never reaches the browser.

- Only logged-in users can chat. The function checks their login and reads **only their own** data.
- Each client gets **30 messages a day** (change with the `COACH_DAILY_LIMIT` secret). Clients can't reset their own count.
- **Cost:** roughly $0.01–0.03 per message at current Claude Opus 5.5 prices ($4 / $20 per million input/output tokens). The daily cap limits the worst case to under about $1 per client per day.
- **Privacy:** to answer, the client's profile and recent logs are sent to Anthropic's API. Mention this in your client onboarding.

### A. Create the usage table
**SQL Editor → New query**, paste all of `supabase/ai-coach.sql`, **Run**.

### B. Get an Anthropic API key
1. Go to <https://platform.claude.com> (the Claude Console, separate from a claude.ai chat account), sign in, and add billing credits under **Billing**.
2. **API Keys → Create Key**, name it `ironhour-coach`, and copy it (`sk-ant-…`). It's shown only once.

> Never put this key in `config.js`, the repo, or a chat message. It goes only into Supabase secrets (next step).

### C. Store the key as a Supabase secret
**Edge Functions → Secrets** (or *Project Settings → Edge Functions*) → **Add new secret**:

| Name | Value |
|---|---|
| `ANTHROPIC_API_KEY` | your `sk-ant-…` key |
| `COACH_DAILY_LIMIT` *(optional)* | e.g. `20` |

### D. Deploy the function
**Option 1: in the browser (no installs)**
1. **Edge Functions → Deploy a new function → Via Editor**.
2. Name it exactly **`coach-chat`**.
3. Delete the sample code, paste all of `supabase/functions/coach-chat/index.ts`, then click **Deploy function**.
4. Open the function's **Details / Settings** and turn **off** *Verify JWT with legacy secret* (or *Enforce JWT verification*), then save. The function checks the login itself; the legacy gateway check can reject logins on projects that use the new API keys.

**Option 2: with the Supabase CLI** (needs Node.js)
```bash
npx supabase login
npx supabase link --project-ref ibgyhqwmnfzyciybfoaw
npx supabase functions deploy coach-chat      # uses supabase/config.toml (verify_jwt = false)
npx supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
```

### E. Test it
Log in on the site, click **💬 AI Coach** and try *"Review my last week of training"*.

| Message in the chat | Fix |
|---|---|
| "The AI coach function isn't deployed yet" | Step D: the function name must match `COACH_FUNCTION` in `config.js` (default `coach-chat`). If Supabase gave it a random name, put that name in `config.js`. |
| "…the Anthropic API key is missing or invalid" | Step C: check the secret name and value, then redeploy. |
| "Your session has expired" right after logging in | Turn off the JWT verification toggle (step D.4). |
| "The AI coach isn't set up yet (run supabase/ai-coach.sql)" | Step A. |
| Any other error | Edge Functions → `coach-chat` → **Logs**. |

To see AI usage per client, there's a ready-made query at the bottom of `supabase/ai-coach.sql`.

---

## Testing locally
Opening `index.html` by double-clicking works for browsing, but sign-up links need a real web address. Serve the folder instead:

```bash
npx serve -l 3000 .          # needs Node.js
# or
python -m http.server 3000   # needs Python
```
Then open <http://localhost:3000>.

## Troubleshooting
| Symptom | Fix |
|---|---|
| "The backend isn't connected yet" | `config.js` still has the `PASTE_…` placeholders, or the URL doesn't start with `https://`. |
| "Invalid API key" | You pasted the wrong key, or a key with a space or newline in it. Copy the publishable/anon key again. |
| Confirmation email never arrives | Check spam. You may have hit the built-in sender's hourly limit; add custom SMTP (step 4). |
| Email link opens `localhost` or an error page | Set **Site URL** and **Redirect URLs** (step 4) to your Netlify address. |
| "permission denied for table …" | `schema.sql` didn't run fully. Run it again and check the output for errors. |
| Coach view says "This account isn't a coach" | Run the insert from step 6 with the exact email you signed up with. |

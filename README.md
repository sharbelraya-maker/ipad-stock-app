# Stock Manager (iPad)

A simple, fast stock app for one person who runs a main stock (warehouse) for a clothing business:

- **Stock list** with instant search (code, color, description), a color filter, sorting and totals (pieces, cost value, selling value). Stays fast with 10,000+ items.
- **Add item** = everything received from a supplier: code, color, description (optional), cost and selling price, quantity received, supplier/invoice. Each item is one code + color, shown as "123 - black".
  - **New code + color:** the item is created with the quantity received.
  - **Existing code + color:** the screen shows *In stock now 5 → after saving 15*, fills in the current prices, and the prices you enter **replace the old ones** (so a price change from the supplier is recorded). The pieces are added to the stock automatically.
  - "Save & add another" keeps the code, prices and supplier so you can quickly enter several colors.
- **Transfer out** to a shop and **Receive back** from a shop (choosing the shop is required): type a code, tap the right color, set the quantity, review, confirm. Transfer out blocks sending more than you have. Receive back is only for items coming back from your shops; supplier deliveries go through Add item.
- **Adjust**, two tabs, each with a required reason:
  - **Count (quantity):** each item starts at the stock on hand; tap − / + or type what you counted (tapping the number selects it, so typing replaces it). The line shows the difference and *before → after*, e.g. **+1** · 12 → 13; the app applies the difference.
  - **Item details:** fix an item's code, color, description or prices. The change is listed in History as "Item edited" with the old → new values (stock is not touched, and it can't be voided; to undo, make another edit).
- **Item screen** (tap an item in the Stock list): view only, with its full history and buttons to Delivery, Transfer, Receive, Count and Edit details.
- **History** of every movement, with filters. You can **void** a movement, which reverses its stock effect.
- **Settings**: shops, CSV exports and full backup, CSV import from your POS export, and a stock check.

It does **not** connect to the Retailman POS and does **not** track the shops' own stock.

Everything runs on **free plans ($0/month)**: Supabase (database + login), Netlify (hosting), GitHub (code, daily keep-alive, weekly backups).

---

## Contents

1. [How it fits together](#1-how-it-fits-together)
2. [Setup, step by step](#2-setup-step-by-step) (about 45 minutes, once)
3. [Put it on the iPad](#3-put-it-on-the-ipad)
4. [First use](#4-first-use)
5. [Backups and restore](#5-backups-and-restore)
6. [Keep-alive (why the database never falls asleep)](#6-keep-alive)
7. [Testing with 5,000 fake items](#7-testing-with-5000-fake-items)
8. [Updating the app later](#8-updating-the-app-later)
9. [Try it on a computer (demo mode)](#9-try-it-on-a-computer-demo-mode)
10. [Troubleshooting](#10-troubleshooting)
11. [For developers](#11-for-developers)

---

## 1. How it fits together

```
 iPad (Safari / home-screen app)
        │  sign in + read/write stock
        ▼
 Supabase (free)  ── Postgres database, login, security rules
        ▲
        │  once a day: small query (keep-alive)
        │  once a week: export all tables (backup, kept 8 weeks)
 GitHub (free)  ── private code repository + Actions
        │
        │  every change to the code
        ▼
 Netlify (free)  ── builds the app and hosts it (plain files, no servers)
```

**Why stock can never get out of sync:** quantities only change through one database function (`create_movement`), which saves the movement and updates the quantities in a single transaction: all lines are saved, or none are. The iPad is not allowed to change a quantity directly. Settings → **Stock check** confirms that every quantity equals the sum of its movements.

**Why entries aren't lost on a bad connection:**
- If the database can't be reached, a red banner says so. Nothing is quietly dropped.
- Unfinished transfers, receipts and counts are saved on the iPad as you type. They survive closing the app or a reload.
- Each entry carries its own receipt number. If the Wi-Fi drops just after you tap Confirm and you tap it again, the entry is still saved only once.

---

## 2. Setup, step by step

You'll create three free accounts. Your friend can create them with their email and then add you as a team member. Do the steps in this order.

> **Keep these somewhere safe (a password manager):** the Supabase database password, the app login password, and the Supabase *secret* key. Never paste the secret key into Netlify or into the app.

### Step 1 — GitHub: create the private repository

1. Go to **github.com** and sign up (free plan).
2. Top right **+** → **New repository**.
   - Name: `stock-manager`
   - Select **Private**
   - Don't add a README (this project already has one).
   - Click **Create repository**.
3. Add your own GitHub account as a team member: repository → **Settings** → **Collaborators** → **Add people**.
4. Upload this project to the repository. The easiest way without the command line is **GitHub Desktop** (desktop.github.com):
   - File → **Add local repository** → choose this project folder.
   - Write a summary such as "First version", click **Commit to main**, then **Publish repository** (keep "Keep this code private" ticked).

   Or from a terminal in this folder:
   ```bash
   git add -A
   git commit -m "First version"
   git branch -M main
   git remote add origin https://github.com/YOUR-ACCOUNT/stock-manager.git
   git push -u origin main
   ```

### Step 2 — Supabase: create the database

1. Go to **supabase.com** → **Start your project** → sign up (free plan). Signing in with GitHub is easiest.
2. **New project**:
   - Name: `stock-manager`
   - Database password: click **Generate a password** and **save it**.
   - Region: the one closest to the shop's location (e.g. *East US* for the US East Coast).
   - Plan: **Free**.
   - Leave the "Data API" option switched on.
   - Click **Create new project** and wait about 2 minutes.
3. Add yourself as a team member: **Organization settings** (top-left menu) → **Team** → **Invite**.

### Step 3 — Supabase: create the tables (run the SQL migration)

1. Left menu → **SQL Editor** → **New query**.
2. Open the file `supabase/migrations/0001_init.sql` from this project, copy **all** of it and paste it into the editor.
3. Click **Run**. You should see "Success. No rows returned".
4. Do the same with the next numbered file, `supabase/migrations/0002_import_validation.sql` (new query, paste all of it, **Run**). It only replaces the CSV import function so it explains a bad row in plain words; it changes no table and no stock, and is safe to run again. If you set the database up before this file existed, run it once now.
5. Then `supabase/migrations/0003_transfer_out_active_shop.sql` the same way. It makes the database refuse a transfer out to a deactivated shop. Run the files in number order. If you ever run one of them again, run every later file again after it, in order: later files replace functions from earlier ones, so an old file run alone puts the old version back (for example 0003, or 0005 run alone, puts back an older `create_movement`).
6. Then `supabase/migrations/0004_supplier_retry_reply.sql` the same way. It makes Add item, after a lost answer and a resend, report the delivery that was really saved instead of the resent quantity. It changes no table and no stock, and is safe to run twice. In general, run every later numbered file in that folder in order; an already running project only needs the files it has not run yet.
7. Then `supabase/migrations/0005_create_movement_no_item_edit.sql` the same way. It makes the database refuse a direct API call that saves an "item edit" as a stock movement. It changes no table and no stock, and is safe to run twice.
8. Then `supabase/migrations/0006_no_nan_prices.sql` the same way. It makes the database refuse a price that is not a number (`NaN`) from a direct API call. It changes no table and no stock, and is safe to run twice.
9. Then `supabase/migrations/0007_movement_total_limit.sql` the same way. It makes the database explain in plain words when one movement or one CSV batch adds up to more than 2,147,483,647 pieces. It changes no table and no stock, and is safe to run twice.
10. Then `supabase/migrations/0008_client_ref_one_use.sql` the same way. It makes the database refuse a save whose reference was already used for a different kind of entry, instead of reporting success. It adds one empty column (`made_by`) to `movements` and changes no stock. A backup made after it can only be restored into a database that has it. It is safe to run twice.
11. Then `supabase/migrations/0009_screen_pin.sql` the same way. It adds the screen PIN (see "First use" below): a table `app_settings` that keeps the PIN only as a scrambled hash, and the functions that check it. It turns on the `pgcrypto` extension (already there on Supabase). It changes no stock, and is safe to run again. Until it has run, Transfer out, Receive back and Add item show an error instead of opening.
12. Check: left menu → **Table Editor** shows `items`, `shops`, `movements`, `movement_lines`, `backup_log` and `app_settings`, each with an "RLS enabled" mark.

### Step 4 — Supabase: the login (one user only)

1. Left menu → **Authentication** → **Sign In / Providers** (on some screens: **Providers** → **Email**):
   - Turn **off** "Allow new users to sign up". This way nobody else can create an account.
   - Keep **Email** sign-in enabled.
2. **Authentication** → **Users** → **Add user** → **Create new user**:
   - The stock manager's email and a strong password.
   - Tick **Auto Confirm User**.
   - Click **Create user**.

### Step 5 — Supabase: copy the keys

Left menu → **Project Settings** (gear) → **API Keys** (and **Data API** for the URL). Copy these:

| What | Where it appears | Used by |
|---|---|---|
| **Project URL** | `https://xxxxxxxx.supabase.co` | Netlify **and** GitHub |
| **Publishable key** (or the legacy **anon public** key) | starts with `sb_publishable_` (or `eyJ…`) | Netlify only, safe to be public |
| **Secret key** (or the legacy **service_role** key) | starts with `sb_secret_` (or `eyJ…`) | GitHub Secrets only. **Never** in Netlify or the app |

### Step 6 — Netlify: put the app online

1. Go to **netlify.com** → **Sign up** with GitHub (free plan).
2. **Add new site** (or **Add new project**) → **Import an existing project** → **GitHub** → allow access → pick `stock-manager`.
3. Build settings fill in automatically from `netlify.toml` (build command `npm run build`, publish directory `out`). Don't change them.
4. Before deploying, open **Environment variables** (or after the first deploy: **Site configuration → Environment variables**) and add:
   - `NEXT_PUBLIC_SUPABASE_URL` = your Project URL
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = your publishable (anon) key
5. Click **Deploy**. After 1–2 minutes you get an address like `https://random-name-123.netlify.app`.
   - Optional: **Site configuration → Change site name**, e.g. `mystock` → `https://mystock.netlify.app`.
6. If you added the environment variables *after* the first deploy: **Deploys → Trigger deploy → Deploy site** so the app picks them up.
7. Open the address and sign in with the user from Step 4.

From now on, every change pushed to GitHub deploys automatically.

> The app is plain files (a "static export"), with no server functions, so it uses very little of Netlify's free allowance. Netlify's dashboard shows your usage under **Usage & billing**.

### Step 7 — GitHub: switch on keep-alive and weekly backups

1. GitHub → your repository → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**. Add two secrets:
   - `SUPABASE_URL` = your Project URL
   - `SUPABASE_SERVICE_ROLE_KEY` = your **secret** key (or legacy service_role key)
2. Go to the **Actions** tab. If GitHub asks, click **I understand my workflows, go ahead and enable them**.
3. Test both workflows now:
   - **Keep database awake** → **Run workflow** → green tick ✔ within a minute.
   - **Weekly backup** → **Run workflow** → green tick ✔. Open the run: under **Artifacts** there is `stock-backup-1`. That's your backup.
4. In the app, Settings → Backup now shows "Automatic weekly (GitHub): today".

GitHub emails the account owner if a workflow ever fails. Treat such an email as a reason to check (see [Troubleshooting](#10-troubleshooting)).

---

## 3. Put it on the iPad

1. On the iPad, open **Safari** (it must be Safari) and go to your Netlify address.
2. Sign in.
3. Tap the **Share** button (square with an arrow) → **Add to Home Screen** → **Add**.
4. Open **Stock** from the home screen: it runs full screen like a normal app, in portrait and landscape.

The login stays remembered. After an iPad reset, just sign in again: all data lives in Supabase, not on the iPad.

---

## 4. First use

1. **Settings → Shops**: add the shops (e.g. "Downtown", "Mall"). You can rename or deactivate them later. Deactivated shops disappear from new transfers (the database refuses a transfer out to one, even from a screen that was already open) but stay in the history, and goods coming back from one can still be received.
2. **Bring in the current stock** from the POS:
   - Export the stock list from Retailman as CSV (a spreadsheet saved as `.csv` works too).
   - Settings → **Import items from CSV** → **Choose CSV file**.
   - Check that each field points at the right column (the app guesses common names such as "Item Code", "Colour", "Qty", "Retail Price").
   - If the file has no color column, fill in **Color when empty** (e.g. "assorted").
   - **Items that already exist**: *Skip existing* (safe default) or *Add quantity*.
   - Check the preview: the counts, and any rows that will be skipped and why (no code, no color, not a price or number, a quantity above 2,147,483,647, a price above 9,999,999,999.99, or a code and color repeated so often that the total passes the quantity limit). Then **Import**.
   - Quantities are booked as "Stock in" movements, so the history starts correctly.
3. Run **Settings → Stock check**. It should say "All good".
4. **Settings → Full backup** to keep a first copy.
5. Optional: **Settings → Screen PIN** to ask for a PIN (4 to 8 digits) before **Transfer out**, **Receive back** and **Add item** open. Under "When to ask for the PIN" choose **Every time** (each visit, and when the app comes back from the background) or **After time without use** (stays unlocked across these screens until 1–60 minutes pass without a tap). Changing or removing the PIN, or changing when it is asked, needs the current PIN. Five wrong PINs in a row lock it for 5 minutes. If the screen locks while you are typing, the entry is kept.
   - **Forgot the PIN?** Supabase → **SQL Editor** → run `update public.app_settings set pin_hash = null;` The screens open without a PIN again; set a new one in Settings.
   - The PIN is a screen lock on the signed-in iPad, not a second password: the email and password are still what protect the data.

Daily use: **Add item** for every supplier delivery (new items, or more pieces of an existing item, at the new price if it changed), **Transfer out** when sending to a shop (then **Print A4** for the transfer note that travels with the goods), **Receive back** when a shop sends items back, **Adjust → Count** after a stock count, **Adjust → Item details** to fix a typo or change a price without a delivery. In History, supplier deliveries appear as "Stock in" and detail fixes as "Item edited".

**A4 transfer note.** After **Confirm transfer**, tap **Print A4** (or later: History → the transfer → **Print A4**). The note shows the transfer number, date, the shop, the note, each item (code, color, description, quantity, selling price, value), the total pieces and total value, and lines to sign for "Sent by" and "Received by". Cost prices are never on it. On the iPad the print screen offers **Print** (AirPrint printer) or, via the share button, **Save to Files** as a PDF named after the transfer. A voided transfer has no Print button.

---

## 5. Backups and restore

Supabase's free plan has **no automatic backups**, so the app makes its own:

| Backup | How | Kept |
|---|---|---|
| **Weekly (automatic)** | GitHub Actions every Sunday exports all tables to JSON + CSV | 8 weeks, under Actions → *Weekly backup* → a run → **Artifacts** |
| **From the app** | Settings → **Full backup** (JSON, restorable), **Stock list** (CSV), **All movements** (CSV) | wherever you save it |

On the iPad the share sheet opens: choose **Save to Files** (iCloud Drive), or email it to yourself.

The app shows **"Last backup: X days ago"** in Settings, and a gentle reminder on the Stock screen if it's more than 7 days old.

### Restore (if the database is ever lost)

Restore loads a backup into an **empty** database, for example a brand-new Supabase project. It refuses to run if there is already data, so it can't mix or double anything.

1. Set up the new Supabase project (Steps 2–5 above, including the user).
2. On a computer with **Node.js 22** installed, in this project folder:
   ```bash
   npm install
   ```
3. Get the backup:
   - From the app: the `stock-backup_….json` file, or
   - From GitHub: Actions → Weekly backup → a run → download the artifact and unzip it. You'll get a folder like `2026-11-29` containing `items.json` etc.
4. Run (Windows PowerShell):
   ```powershell
   $env:SUPABASE_URL = "https://NEW-PROJECT.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY = "the-new-secret-key"
   node scripts/restore.mjs "C:\path\to\stock-backup_2026-11-29_1000.json" --owner-email stock.manager@example.com
   ```
   (macOS/Linux: `SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/restore.mjs <backup> --owner-email ...`)
5. Update the Netlify environment variables and the GitHub secrets if the project changed, then redeploy.
6. In the app: Settings → **Stock check**.

---

## 6. Keep-alive

Supabase pauses free projects after about a week without activity. The **Keep database awake** workflow runs every day and makes a small real query, so this never happens. It uses about 1 minute of GitHub's free 2,000 Actions minutes per month (private repositories); the weekly backup uses about 4 more.

If the project ever got paused anyway (for example the secrets were wrong for a week), open supabase.com → the project → **Restore project**. No data is lost by a pause.

---

## 7. Testing with 5,000 fake items

Use a **test** Supabase project (free accounts can have two), or do this **before** entering real data, because the clean-up deletes everything.

1. Supabase → SQL Editor → New query → paste `supabase/seed/seed_fake_items.sql`.
2. Change `CHANGE-ME@example.com` on line 11 to the app user's email → **Run** (about 10 seconds).
3. Use the app: search, scroll, transfers. It should stay fast.
4. **Clean up before real use:** paste `supabase/seed/clear_all_data.sql` → **Run**. This deletes all items, shops, movements and backup records (the login stays). There is no undo.

---

## 8. Updating the app later

- **Code changes:** push to GitHub (`main` branch). Netlify rebuilds and deploys automatically in 1–2 minutes. On the iPad, close and reopen the app to get the new version.
- **Database changes:** add a new numbered file in `supabase/migrations/` (use the next free number; after `0009_screen_pin.sql` that is `0010_….sql`) and run it once in the SQL Editor. Never edit or re-run old migrations on the live database without a backup.

---

## 9. Try it on a computer (demo mode)

You can try the whole app without any accounts. It uses a temporary database in memory, with the same tables and rules, and everything is lost when you stop it.

```bash
npm install
npm run demo          # with 5,000 fake items
npm run demo:empty    # empty database
```

Open **http://localhost:8787** and sign in with `demo@example.com` / `demo-password`. Stop it with Ctrl+C.

(Demo mode is for trying and testing only. It is never deployed.)

---

## 10. Troubleshooting

| Problem | What to do |
|---|---|
| App says **"Almost there — not connected to its database"** | The Netlify environment variables are missing or misspelled (Step 6). Fix them, then Deploys → Trigger deploy. |
| **"Wrong email or password"** | Check the user in Supabase → Authentication → Users. You can set a new password there (⋯ → Send password recovery, or delete and re-create the user: the data stays, but then run `update` below). |
| **Red banner "Can't reach the database"** | Check the iPad's internet. If the internet works, check supabase.com: is the project paused? Click Restore project. Your typed entry stays on screen; tap Confirm again when it's back. |
| **Keep-alive or backup workflow failed** (GitHub email) | Actions → open the failed run → read the red step. Usually a wrong or missing secret (Step 7). Fix it and click **Re-run jobs**. |
| Restore says **401** | Use the legacy `service_role` key (Project Settings → API Keys → Legacy) instead of the new secret key. |
| **"Not enough stock"** when confirming | Someone else (or another screen) changed the stock. The review shows the current numbers; lower the quantity. |
| **Cannot void** ("would go below zero") | Items from that movement were already sent out again. Void the later movement first, or use Adjust. |
| An item has a typo in its code/color, or a price must change | Adjust → **Item details** (or open the item → **Edit details**), fix it, give a reason, Save. The change is kept in History. |
| Re-created the user in Supabase and now see no data | Data belongs to the user's id. Run in SQL Editor (with the new user's email): `update public.items set owner_id = (select id from auth.users where email='NEW@EMAIL') ;` and the same for `shops`, `movements`, `movement_lines`, `backup_log`. |

---

## 11. For developers

**Stack:** Next.js 16 (App Router, static export) · TypeScript · Tailwind CSS 4 · Supabase JS · PapaParse.

```
src/app/              screens: / (stock), add (supplier delivery), transfer, receive, adjust,
                      history, movement (?id=), item (?id=), settings
src/components/       MovementEditor (shared by transfer/receive/adjust),
                      ItemPicker, ItemDetail, Select (custom dropdown), CsvImport, …
src/lib/api.ts        every database call
supabase/migrations/  tables, indexes, RLS, stock functions
supabase/seed/        fake data + clear-all scripts
scripts/              keepalive, backup, restore, test-sql, demo-server, make-icons
.github/workflows/    keep-alive (daily), backup (weekly)
```

**Commands**

```bash
npm run dev        # Next.js dev server (needs .env.local, see .env.example)
npm run build      # production build → out/
npm run test:sql   # runs the migration on an in-memory Postgres and checks
                   # stock logic, security rules, search speed, seed/clear scripts
npm run demo       # full app + in-memory database on http://localhost:8787
npm run icons      # regenerate the app icons
```

**Database design**

- `items` unique on (owner, lower(code), lower(color)) (no size: the shop doesn't use sizes). `search_text` and `code_sort` are generated columns (trigram index for search, numeric-aware code sorting).
- `movements` (header) + `movement_lines` (with cost/selling price snapshots and qty before/after). `ADJUSTMENT` lines store the difference in `quantity` and the count in `counted_qty`.
- All writes go through `create_movement`, `void_movement`, `receive_from_supplier` (Add item), `edit_item` (Adjust → Item details, logged as `ITEM_EDIT` with `changes` old/new), `create_item` and `import_items` (`SECURITY DEFINER`, each checks `auth.uid()`). The `authenticated` role cannot insert, update or delete items or movements directly.
- RLS on every table: rows are visible only to their `owner_id`.
- `client_ref` on movements makes saves idempotent.
- Lists use `search_items`, `stock_totals`, `list_movements` and `item_movements` (server-side filtering, sorting and paging).

**UI rules followed:** large touch targets (≥ 48 px), numeric keypad on quantity/price fields (`inputmode`), custom-styled dropdowns everywhere (no native `<select>`), USD with 2 decimals, toasts for success and errors, confirmation before destructive actions, light and dark mode.

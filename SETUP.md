# QuickCart — setup & reference (all notes in one file)

> Merged from: SETUP.md, BACKEND-GUIDE.md, LAUNCH-CHECKLIST.md, docs/LAUNCH-CHECKLIST.md, docs/CODE-MAP.md, docs/DATABASE.md, docs/MIGRATIONS.md, UPGRADE-NOTES.md, firebase-rules/ROLLBACK-open-rules.json, APP-LAYER.md, CHANGES.md, UPGRADE-NOTES.md (v5.2), QCPOS.md  *(merged to stay under GitHub's 100-files-per-upload limit)*


---

<!-- ══ SETUP.md ══ -->

# QuickCart — what YOU must do to go live

Everything in the code is built and tested. These are the steps only you can do (accounts, keys, domain).
Do them **in this order**. Each step says how to check it worked. Budget: 1–2 hours.

> After step 5, log in as **admin** and open **🩺 Launch check** in the menu — it shows ✅/❌ for everything below and tells you what is left.

---------------------------------------------------------------------------------------------------

## 1 · Put the project on Vercel
1. Unzip this project. Push the folder to a **GitHub** repository (private is fine).
2. Vercel → **Add New → Project** → pick that repository → **Deploy** (no build settings needed).
3. Open the site address Vercel gives you. You should see the landing page.

## 2 · Firebase (your database)
The app already points at the Firebase Realtime Database used before (`sneakerai-c96f0`).
1. Firebase console → that project → **Project settings → Service accounts → Database secrets** → **Show / Copy**.
2. You will paste it into Vercel as `FIREBASE_DB_SECRET` in step 5.
3. **Do not publish new rules yet** — that is step 6 (order matters).

*Using a different Firebase project?* Tell me — the database address appears in a few files and must be changed there.

## 3 · Email (password reset + Contact page)
1. Create a free account at **resend.com** → *Domains* → add your domain and add the DNS records it shows (at your domain registrar).
2. Resend → *API Keys* → create one → copy it (`RESEND_API_KEY`).
3. Choose a sender on that domain, e.g. `QuickCart <no-reply@yourdomain.com>` (`MAIL_FROM`).
Without this, password-reset emails and the Contact page email will not work (contact messages are still saved and visible in **Backend → Inbox**).

## 4 · Payments (so customers can pay you)
QuickCart does not need a payment-gateway key of its own. Subscriptions are paid by **invoice + bank transfer** (you raise the invoice in **/backend → Subscriptions**). Each store owner connects **their own** payment-gateway account (Monnify, OPay or Flutterwave), or just adds the details of any local bank account, in their dashboard → **Settings → Payments**.

## 5 · Environment variables in Vercel
Vercel → your project → **Settings → Environment Variables**. Add (see `.env.example` for the full list with notes):

| Name | What to put |
|---|---|
| `QC_ENC_KEY` | any random 32+ characters (never change it later) |
| `QC_ADMIN_PASSWORD` | a long password — this is your **admin** login |
| `FIREBASE_DB_SECRET` | the secret from step 2 |
| `APP_URL` | `https://yourdomain.com` |
| `RESEND_API_KEY`, `MAIL_FROM` | from step 3 |

Then **Deployments → ⋯ → Redeploy**. Log in at `/login` with username **admin** and your `QC_ADMIN_PASSWORD`, open **🩺 Launch check**.
At this point everything should be ✅ **except** “Secure mode” and “Database rules are LOCKED”.

## 6 · Lock the database (VERY IMPORTANT — do not skip)
Until you do this, anyone who knows a store’s link can read/change that store’s data (customers, orders). Do it in this exact order:
1. Vercel → add `QC_SECURE_DB` = `1` → **Redeploy**.
2. Launch check → “Firebase accepts the access tokens this server issues” must be ✅. (If ❌: the database secret is wrong.)
3. Firebase console → **Realtime Database → Rules** → delete what’s there → paste the contents of **`database.rules.json`** → **Publish**.
4. Launch check again → “Database rules are LOCKED” ✅ and “One store cannot read another store’s data” ✅.
5. Test by hand (5 minutes): log in as a test owner → dashboard loads; open a store link in a private window → products show; place a test order; POS sale works.
6. **If anything breaks:** Firebase → Rules → paste **`firebase-rules/ROLLBACK-open-rules.json`** → Publish. Everything returns to how it was (but unlocked) while you investigate.
Owners who were already logged in simply log in again once.

## 7 · Your own domain
1. Vercel → **Settings → Domains** → add `yourdomain.com` and `www.yourdomain.com` → add the DNS records at your registrar.
2. Make sure `APP_URL` matches. Open `https://yourdomain.com/sitemap.xml` — it should list the pages.
3. *(Optional)* For automatic custom domains for your customers add `VERCEL_API_TOKEN` + `VERCEL_PROJECT_ID` (see `.env.example`).

## 8 · Back up your data (the app no longer has a backup page)
Firebase → Realtime Database → **Backups** (scheduled daily backups, on the Blaze plan) — turn it on. Also use **Dashboard → Import · Edit · Export → Export** for a product export any time.

## 9 · Legal wording
`/terms` and `/privacy` are plain-language templates. Before taking money, have a Nigerian lawyer review them and add your **registered company name and address**. Edit them by changing `terms.html` / `privacy.html`.

## 10 · Your first-day test (do it yourself, as a customer)
1. Visit `/register` → create a store (tick the Terms box) → you land in the dashboard (trial: 14 days).
2. **Import** a few products (CSV) → open the store link → products show → add one to cart → place an order.
3. Open **POS** → ring up a cash sale.
4. Log out → **Forgot password** → you receive the email.
5. **My Plan → Pay / renew** (an invoice marked paid in /backend) → plan shows Active.
6. Use the **Contact** page → you receive the email and see it in **Backend → Inbox**.
7. In **Backend**, change something small, **Preview**, then **▶ Run** (see BACKEND-GUIDE.md).

---------------------------------------------------------------------------------------------------
Questions? Everything here can also be asked of me — just say which step.


---

<!-- ══ BACKEND-GUIDE.md ══ -->

# Your Backend — control the whole platform without code

Log in as **admin** → left menu → **🛠 Backend**. Only you see it.

## The idea (4 lines)
1. You change things → saved as a **draft** (nobody else sees it).
2. **👁 Preview** shows the draft in your own dashboard, as an owner on the plan you pick.
3. **▶ Run — push live** publishes it to **every owner, staff and visitor** within ~1 minute. No redeploy, no code.
4. Mistake? **History → ↶ Roll back** puts any earlier release back in one click.

The bar at the top always tells you: *“● 3 unpublished changes”* or *“✓ Live = Draft”*.

## What each tab does
| Tab | Use it to… |
|---|---|
| 🏠 Overview | see owners, paying, on trial, trials ending, estimated monthly revenue |
| 🧩 **Features** | turn any dashboard feature **on/off**, set a **minimum plan** (shows 🔒 + upgrade prompt), rename it, change its icon, add a **NEW / BETA / SOON** badge, reorder, roll out to **only X % of owners first**. Also switch parts of the POS (split payments, scanner…) |
| 💰 Plans & pricing | change plan **names, prices, features, “Most popular”**, hide a plan, and the **free-trial length**. Website, sign-up and payments all follow |
| 📣 Announcements | banners for owners / POS / website / stores, with colours, links, start–end dates, only for certain plans |
| 🎁 What’s new | post release notes: pop up once for every owner + a “What’s new” page in their menu |
| 📄 Pages | **build new pages** that appear in every owner’s menu (training videos, tips, support, offers): headings, text, pictures, buttons, YouTube/Vimeo, lists, FAQ, embeds |
| 🌐 Website | landing-page headline & buttons, top announcement bar, **real** numbers and **real** customer reviews, extra FAQ answers, support email, footer note |
| 🎨 Look & feel | main colour, second colour, corner roundness for every dashboard/POS |
| 🚦 Controls | **Maintenance mode**, **close/open sign-ups**, trial length |
| 👥 Owners | search owners; **+7 days trial**, **grant a plan**, **suspend/activate**, open their store |
| 📬 Inbox | messages from your Contact page; reply, mark read, delete |
| 🕘 History | every release, roll back, scheduled releases, activity log |

## Recipes
**Turn a feature off for everyone** → Features → switch **On** off → ▶ Run.
**Make a feature Pro-only** → Features → *Min plan* = Pro+ → ▶ Run. Starter owners see 🔒 and an “Upgrade” prompt.
**Test a new feature on 10 % of owners first** → Features → *Rollout %* = 10 → Run → later 100 → Run.
**Black-Friday banner** → Announcements → ＋ New → text, tick *Public website* and *Owner dashboard*, set Start/End → Preview → Run.
**Change a price** → Plans & pricing → type the new monthly price → Run. (Owners who already paid keep what they paid for; new payments and the website use the new price.)
**Announce an upgrade** → What’s new → ＋ Post a release note → Run. Every owner gets a pop-up once.
**Add a training page** → Pages → ＋ New page → add Heading, Video, Button blocks → Run.
**Planned downtime** → Controls → Maintenance **ON** (+ “back at 3 PM”) → Run (it asks you to confirm). When done: switch it off → Run. You are never locked out.
**Schedule a release for tonight** → press ▶ Run → **Schedule instead…** → pick the time.
**Undo anything** → History → ↶ Roll back.

## Good to know
* Your admin account always sees everything (tagged ON/OFF/🔒) so you can’t lock yourself out. Use **Preview** to see what owners see.
* Turning features off/locking them is a *display* control. It is meant for packaging and rollout, not as a security boundary.
* Pictures you upload in Pages/What’s new are small (auto-compressed). For big images paste a link.
* Real numbers only: the landing page no longer shows made-up stats or testimonials. Add true ones in **Website**.


---

<!-- ══ LAUNCH-CHECKLIST.md ══ -->

# Go / No-go checklist

**Must be ✅ before you charge customers**
- [ ] 🩺 Launch check shows no red ❌ (admin → Launch check)
- [ ] Database rules **locked** (SETUP.md step 6) and tested
- [ ] A real small payment (bank transfer) tested end to end
- [ ] Email working (password reset arrives; Contact page emails you)
- [ ] Your domain + `APP_URL` set; HTTPS works
- [ ] Terms & Privacy reviewed by a lawyer; company name added
- [ ] You changed `QC_ADMIN_PASSWORD` to something long and private
- [ ] Firebase scheduled backups on
- [ ] Landing page shows **no invented numbers/reviews** (Backend → Website: add only true ones)

**Nice to have**
- [ ] Custom-domain automation (`VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID`)
- [ ] A **What’s new** post and a welcome **Page** (training video) built in the Backend
- [ ] Support email on the Website tab

**Known limits (be aware)**
- Product **cost price** is stored on the same record as the selling price, so a technical visitor can see it in a store’s product feed. Don’t rely on cost being secret.
- Shoppers’ stock deduction is allowed from the storefront (they can only *lower* stock, never raise it).
- Feature locks in the Backend are display controls, not security.


---

<!-- ══ docs/LAUNCH-CHECKLIST.md ══ -->

# Launch checklist

## A. Vercel environment variables (Project → Settings → Environment Variables)
| Name | Value | Why |
|---|---|---|
| `QC_ENC_KEY` | 40+ random characters | signs logins, encrypts payment keys — **never change after launch** |
| `QC_ADMIN_PASSWORD` | strong password | your `/backend` login (username `admin`) |
| `FIREBASE_DB_SECRET` | Firebase → Project settings → Service accounts → Database secrets | server access when rules are locked |
| `QC_SECURE_DB` | `1` | turns on locked rules |
| `ADMIN_EMAIL` | your email | new-lead alerts + ticket alerts |
| `RESEND_API_KEY` (or `BREVO_API_KEY`) + `MAIL_FROM` | from the email provider | sending mail. Verify your domain with them. |
| `APP_URL` | `https://yourdomain.com` | links in emails |
Redeploy after saving.

## B. Firebase
1. Realtime Database → Rules → paste `database.rules.json` → Publish.
2. Enable backups (see docs/DATABASE.md).

## C. First-day tests (do these yourself, in order)
1. Open `/signup`, submit a test lead → check **you receive the email** and see it in `/backend` → Leads. Click *Resend* on the welcome page → second email arrives.
2. In `/backend` → Migrations → run **2026-001** (Preview, then Run) if you already have customers.
3. Leads → Open → tick modules → **Register as client** → copy the login.
4. Log in at `/login` as that client → confirm only the ticked modules appear. Untick one in Clients → within 5 minutes it disappears.
5. Settings → Security: change the password; set a staff password; staff log in with Company ID = the owner's email.
6. HR → Stores & Outlets: add an outlet; create a cashier assigned to it; log in as the cashier → POS shows the outlet and cannot change it.
7. POS: sell, print the receipt on the real thermal printer (paper width in POS settings, margins None).
8. Turn Wi-Fi off in the POS → popup appears → sell → Wi-Fi on → sale uploads; Orders shows ⚡ OFFLINE.
9. Settings → Payments: add Monnify/Flutterwave keys in **test mode**, run a test card sale at the POS.
10. HR → Attendance Devices: add a machine (needs your physical device).
11. Phone check: open landing, signup, POS on a real phone.

## D. Things only you can do
* Create merchant accounts with a gateway (Monnify / Flutterwave) and test payments with their test cards.
* Test a real attendance machine (models differ; see HR → Attendance Devices for the bridge-script fallback).
* Get Terms/Privacy reviewed by a Nigerian lawyer (they were edited for the new sign-up model).
* Put your bank details on the platform invoices (note field when creating an invoice).
* Connect your domain in Vercel and add `https://yourdomain.com` to Firebase → Authentication allowed domains if you use it.


---

<!-- ══ docs/CODE-MAP.md ══ -->

# QuickCart — Code Map ("where do I go to change X?")

Every file starts with a banner comment listing its SECTIONS. Search for the heading text (e.g. `7 Rules editor`) and you land on the exact block.
To upgrade one feature, replace ONLY that file (or that section). Files never depend on each other's internals — they talk through `QS` (the shared helper) and the database.

## 1. Customer-facing pages
| What you want to change | File | Notes |
|---|---|---|
| Home page text, hero, sections | `landing.html` | Login modal + login code are at the bottom (`doLogin`, `doStaffLogin`) — don't delete |
| Sign-up form (lead capture) | `signup.html` | Sends `action:'register'` to `/api/auth` → creates a LEAD, not an account |
| "What happens next" page | `welcome.html` | Has the resend button (`action:'lead-resend'`) |
| Pricing page | `pricing.html` | Prices come from `assets/qc-catalog.js` — never edit prices here |
| Features / FAQ / How it works / Contact / Terms / Privacy | the `.html` of the same name | Nav + footer: `assets/site.js`. Colours/fonts: `assets/qc-site-theme.css` |
| Renewal page | `payment.html` | Plain page; no card form |
| **Fonts, colours, buttons, sidebar look (whole site)** | `assets/qc-theme.css` | Section 1 "TOKENS" controls everything |

## 2. Prices, modules & who sees what
| Need | File / section |
|---|---|
| Add a module / change a price / rename | `assets/qc-catalog.js` → `MODULES` (one entry each) |
| Quick-pick templates (Hotel, Clinic…) | `assets/qc-catalog.js` → `BUNDLES` |
| Annual discount, VAT | `assets/qc-catalog.js` → `ANNUAL_DISCOUNT`, `VAT` |
| Hide menus a customer didn't buy | `assets/qc-entitle.js` (reads `qc_modules`) |

## 3. Dashboard modules (each is one file; `QS.mount('panel', …)` at the bottom)
| Module | File | Tabs / sections |
|---|---|---|
| Shared helpers (database, tables, forms, audit log, panel mounting) | `assets/qc-suite.js` | `QS.db`, `QS.table`, `QS.mount`, `QS.log` |
| Accounting & Books | `assets/qc-books.js` | Ledger engine `ledger()`; tabs Overview · Journal · Books · Receivables · Payables · Expenses · Reports · Budgets · Assets · Setup |
| HR, attendance, payroll, outlets, activity log | `assets/qc-hr.js` | Staff form · Activity Log · Login Sessions · Attendance · Attendance Devices · Payroll · Stores & Outlets |
| Production, Advanced Inventory, Wholesale | `assets/qc-ops.js` | Section headings `PRODUCTION`, `ADVANCED INVENTORY`, `WHOLESALE & PRICING` |
| Customers, Loyalty, Marketing | `assets/qc-crm.js` | `CUSTOMERS`, `LOYALTY`, `MARKETING` |
| Services, Hotel, Hospital (+lab), Lounge & Bar | `assets/qc-verticals.js` | One section per vertical |
| Invoicing (11 document types) | `assets/qc-invoices.js` | Print template = section 3 |
| Security & Fraud | `assets/qc-security.js` | Rules = section 1, detection = section 2 |
| Help centre + tickets | `assets/qc-help.js` | Add articles in `ARTICLES` |
| Settings → Security (passwords), Payments (gateway keys), banners, limits | `assets/qc-settings.js` | |

## 4. Point of Sale
| Need | File |
|---|---|
| Filter drawer, price levels, coupons, flash sales, manager PIN, thermal receipt, offline popup/bar, session log, services in POS | `assets/pos-v60.js` (sections are commented) |
| Cart, checkout, original sale logic | `pos.html` (inline script) + `assets/pos-ext.js` |
| Product card UI | `_src/src/pos.jsx` (+ compiled `assets/pos.js`) |
| Online card payment | `pos.html` → `cardOnline()` → `/api/gateway` |
| Offline caching of the app itself | `sw.js` (bump `quickcart-vNN` when you add files) |

## 5. Server (Vercel functions in `/api`)
| File | Job |
|---|---|
| `auth.js` | Login, staff login, **sign-up leads**, passwords, staff accounts, tickets |
| `console.js` | Everything the Backend Console does (leads, clients, modules, invoices, migrations, DB move) — admin only |
| `gateway.js` | Card/transfer payments for each merchant (Monnify, Flutterwave) |
| `attendance.js` | Fingerprint/face machines (ZKTeco push) + webhook |
| `_qc.js` | Shared security helpers (tokens, encryption, rate limiting) |
| `_mail.js` | Email sending |
| `contact.js`, `forgot-password.js`, `reset-password.js` | As named |
| `terminal.js`, `webhook.js` | Bank POS terminals and bank-alert webhooks (any bank) |

## 6. Backend Console
`backend.html` (open `/backend`). Sections are commented: AUTH · API · OVERVIEW · LEADS · CLIENTS · INVOICES · TICKETS · ANNOUNCE · CATALOG · MIGRATIONS · DBMOVE · AUDIT · SECURITY.
Adding a migration: `api/console.js` → `MIGRATIONS` array (append only).

## 7. Database rules
`database.rules.json` — publish in Firebase console → Realtime Database → Rules.


---

<!-- ══ docs/DATABASE.md ══ -->

# How the database works

## What you use today: Firebase Realtime Database (Google)
* One Firebase project holds **all customers**. Each customer's data lives under their own branch: `users/<owner>/…` (products, orders, settings, hotel, hospital…).
* **Staff and the owner share the branch.** The server issues a signed token that says "this person belongs to owner X"; Firebase rules only allow access to branch X.
* **Audit trail** (staff activity + sessions) lives at `audit/<owner>/…`, *outside* the branch, with a rule that staff cannot read it. Activity entries can be added but never edited/deleted.
* **Platform-only data** (leads, client records/modules, invoices, tickets, console audit, encrypted payment keys) is under `users/user_*`, `leads`, `platform`, `tickets`, `devices`: locked to the server.
* A customer can be moved to **their own Firebase project** (Console → Database move). The shared database stays as a backup copy.

### Is Firebase the right choice?
| | Firebase RTDB (now) | Postgres (Supabase / Neon) |
|---|---|---|
| Speed to launch | ✅ already built | ❌ would need a rewrite of every module |
| Real-time screens | ✅ built in | needs extra work |
| Offline sync | ✅ we added our own queue | same |
| Reporting over millions of rows | ⚠️ weaker (no SQL joins) | ✅ best |
| Cost at small/medium scale | ✅ cheap | ✅ cheap |
**Recommendation:** launch on Firebase (it works and is tested). Plan to add Postgres only for heavy reporting once a single customer has > ~200k orders. Until then, move big customers to their own Firebase project.

### Must-do before real customers
1. Set `QC_SECURE_DB=1` and `FIREBASE_DB_SECRET` in Vercel, publish `database.rules.json`. Without this, rules may be open.
2. Turn on **daily automatic backups** in the Firebase console (Blaze plan) or schedule an export — the customer-side "Download backup" is only for customers.
3. Remember Realtime Database has a ~1 GB-per-database soft comfort zone; that is why "Move to own database" exists.


---

<!-- ══ docs/MIGRATIONS.md ══ -->

# Migrations — what they are and what to do

**Plain English:** when a new version of QuickCart changes *how data is stored*, customers who signed up on the old version still have data in the old shape. A migration is a small, safe script that converts the old data to the new shape. You press a button; it runs for all customers.

Open **Backend Console → Migrations**. Each card says what it changes.
1. **Preview** first — shows how many records would change. Nothing is modified.
2. **Run now** — does it and records the date. A migration never runs twice.

Shipped with this version:
| Migration | Why you need it |
|---|---|
| `2026-001-grandfather-modules` | Old customers have no module list. This gives them every module so nothing disappears; then trim each in Clients. **Run this first.** |
| `2026-002-normalise-usernames` | Fixes upper/lower-case login mismatches |
| `2026-003-move-audit` | Copies old staff activity/sessions into the owner-only audit area (originals kept) |
| `2026-004-order-source` | Tags old orders as POS/online so reports split correctly |
| `2026-005-default-outlet-settings` | Prepares settings nodes the new screens expect |

**Database move** (separate tool in the console) is a different thing: it copies one customer to their own Firebase project, verifies it, then switches them over.

Adding your own later: append an object to `MIGRATIONS` in `api/console.js` with a new `id`. Never edit an old one.


---

<!-- ══ UPGRADE-NOTES.md ══ -->

# QuickCart — upgrade 54 (launch build)

Start with **SETUP.md** (what you must do) and **BACKEND-GUIDE.md** (how to use your new Backend).

## NEW: 🛠 Backend (admin only)
No-code control center: Features (on/off, min plan, rename, badge, order, % rollout), Plans & pricing, Announcements, What’s new, custom Pages, Website content, Look & feel, Maintenance/sign-up switch, Owners, Inbox, History with rollback and scheduled releases. Draft → Preview → ▶ Run → live for everyone in ~1 minute.
Files: `api/platform.js`, `api/_platform.js`, `assets/backend.js` (admin UI), `assets/platform.js` (runtime loaded by dashboard/POS/store/website). Plans/trial/sign-up now come from the published config (`api/_plans.js`).

## Security (the big one)
* The database was fully open (anyone could read/change any store). Now: per-store access tokens (`QC_SECURE_DB=1`) + locked rules (`database.rules.json`; rollback copy in `firebase-rules/`). Shoppers can still browse, order and lower stock; nothing else.
* Login / staff login / register / forgot-password are rate-limited (brute-force lockout). Passwords ≥ 8. Terms must be accepted at sign-up.
* `/api/health` + **🩺 Launch check** page (admin) verify your whole setup, including that the rules really lock the database.
* Security headers in `vercel.json`.

## Fixed
* **Landing “image keeps growing”** — real cause: duplicate React keys in the live-sales feed. Fixed at the source (+ height clamp).
* **Banners from the Page Editor didn’t display** — the Page Editor had no banner/picture option. Added: top slider banner, banner strip, picture, gallery, video, reviews, contact block — with direct photo upload. (Store-builder banners already worked.)
* New sign-ups were sent to the old card page — now go to the dashboard.
* POS: card options, terminal-waiting, camera scanner and scan-confirmation screens were unstyled; empty-cart text was huge; Settings now solid and tidy.
* App icons / favicon / social image were missing (manifest pointed at files that didn’t exist) — added.
* Admin account moved to its own store (`users/admin`); old deal-site pages (store/submit/track-click) and their menu items removed.
* Landing page no longer shows invented stats (“₦2.4B”, “2,400+ stores”, “99.9% SLA”) or fake testimonials — add real ones in Backend → Website.

## Also in this build
Marketing pages (/features /demo /how-it-works /pricing /faq /contact /terms /privacy), contact form → your email + Backend inbox, Billing & Card and Backup removed (no card needed; trial starts instantly), **My Plan** page for owners, Import · Edit · Export (CSV, Excel, JSON, JSONL, XML, HTML, Markdown, TSV), coupon store dropdown, sitemap.xml / robots.txt.

## Tested (real headless Chrome against a copy of the deployment + fake secure Firebase)
Landing soak test (110 s), all marketing pages desktop+mobile, sign-up, all 22 dashboard panels, import/edit, banners from Page Editor, POS cash sale, staff login, 18 attacker probes against the locked rules, the whole Backend (edit → Run → owner/visitor/pricing/payments/sign-up see it; maintenance; rollback; preview; owners; inbox; POS switches).
**Not testable here:** the real Firebase rules engine, real payment providers, real email — that is why SETUP.md step 6 has Launch check + a rollback file.


---

<!-- ══ firebase-rules/ROLLBACK-open-rules.json ══ -->

## Emergency rollback: open Firebase rules

Paste this into Firebase → Realtime Database → Rules only if you must undo the locked rules quickly:

```json
{
  "rules": {
    "users": {
      ".indexOn": ["username", "email", "owner"],
      "$k": {
        ".read":  "!$k.matches(/^(user_|staff-)/)",
        ".write": "!$k.matches(/^(user_|staff-)/)"
      }
    },
    "billing":  { ".read": false, ".write": false },
    "payments": { ".read": false, ".write": false },
    "backups":  { ".read": false, ".write": false },
    "contact_messages": { ".read": false, ".write": false },
    "dbmap":    { ".read": true,  ".write": false },
    "$other":   { ".read": true,  ".write": true }
  }
}
```


<!-- ══ APP-LAYER.md ══ -->
# QuickCart mobile app layer (v5)

Phones and tablets get an app-style layout. **Desktop is unchanged**: all layout rules sit under `html.qc-app`,
a class that is only set on narrow screens (<= 900px) or touch devices up to 1400px wide.

Preview on a laptop: add `?qcapp=1` to any URL (`?qcapp=0` turns it off, `?qcapp=reset` clears it).

## New files (assets/)
| File | Purpose |
|---|---|
| `qc-install.js` | Install controller. Android/Chrome one-tap prompt; iPhone/iPad "Add to Home Screen" guide; in-app-browser warning. Lives in the top window (index.html) and child iframes reuse it. |
| `qc-app.css` | All app-mode styles (scoped under `html.qc-app`). |
| `qc-app.js` | Mode detection, safe areas, install icon, table-to-cards, pop-ups to bottom sheets, keyboard handling, pull-to-refresh. |
| `qc-app-admin.js` | Dashboard: app bar, bottom tabs (Home, Orders, POS, Products, More), "More" screen built from the live sidebar, Back-button history. |
| `qc-app-pos.js` | POS: floating sale bar, slide-up sale sheet, "..." menu that triggers the original toolbar buttons. |

## Edited files
- `index.html`: viewport-fit=cover, iOS home-screen meta tags, loads qc-install.js, installed app opens straight to /dashboard (or /login) with a shorter loader.
- `manifest.json`: start_url `/?source=pwa`, app shortcuts (POS, Orders, Dashboard), categories.
- `sw.js`: cache v17, precaches the new files, **offline fix**: cached pages now match even with the router's `?timestamp` query.
- `admin.html`, `pos.html`, `store-builder.html`, `page-editor.html`, `backend.html`, landing + marketing pages: added the includes (nothing removed).

## Notes
- The layout adapts live: iPad portrait = bottom tabs, iPad landscape = side navigation kept, touch-sized.
- The More screen mirrors `aside.sidebar`, so new modules and role/plan restrictions apply automatically.
- Store Builder / Page Editor headers: Save / Publish / View live / undo / redo are reachable on phones.
- Customer storefront (`shop.html`) is deliberately untouched.
- Deploy, then on Android Chrome the install icon installs in one tap; on iPhone it opens the Share guide.

## v5 — OPay-style app design
- **Home** (phones / iPad portrait): greeting header with support + order bell, black hero card (Today's sales with eye toggle,
  orders today / 7 days / all time, New sale + Share store), 4-column circular-icon quick actions, smart banner
  (add product / share link / orders need attention / install app), industry tools (Hotel, Hospital, Lounge, Services...),
  recent orders list, weekly sales bars. All values come from the same data as the desktop dashboard (`window.QC_DASH`).
- **More**: all features as a 4-column coloured icon grid, grouped in white cards, with search. Mirrors the live sidebar.
- **No sideways scrolling**: every table is a two-column card with all fields shown; module tabs and builder tabs wrap;
  POS categories wrap and collapse behind "Show all categories".
- Grey canvas, white cards, filled inputs, pill status chips.
- Tablet landscape keeps the original desktop-style dashboard (side navigation) with touch-sized targets.
- Service worker cache bumped to v18.
- Don't name classes with "card" in them: the shared theme styles `[class*=card]` (borders), which is why the layer uses `qa-pnl`.

## Install icon (permanent)
The install icon stays in the browser permanently, even after installing and later uninstalling. It only hides while QuickCart is running inside the installed app. The Home "Install QuickCart" banner hides after an install on that device, but the top icon never does. Service worker cache: v19.


## Login flow in the installed app (v5.1)
- New `app-login.html`: a full-screen, OPay-style login (Owner / Staff switch, show-password eye, forgot-password bottom sheet, remembers the last account so returning users only type their password, "Switch account" to change).
- Inside the installed app the marketing home page is never shown. `index.html` (`appMode()`): `/` and `/login` open the app login when signed out, or the dashboard when signed in. Logging out, an expired session, or opening a protected page while signed out all land on the app login.
- Back button after logout cannot reopen the dashboard (history is replaced).
- The normal website in a browser is unchanged. Preview the app login on a laptop with `?applogin=1` (`?applogin=0` turns it off).
- Only the last account's name/email is remembered (`qc_last_login`) — never the password.
- Service worker cache: v20 (precaches `app-login.html`).


<!-- ══ CHANGES.md ══ -->
# v5.2.1 — QC POS (camera point of sale)
New additional POS: `/qcpos` — recognise products by phone camera, build a cart, hand off to the existing POS checkout. On-device vision engine (no model download, no frame uploaded), per-object tracking with duplicate prevention, confidence policy (auto / confirm / manual), variant-aware matching, cashier feedback with owner approval, admin reports. See **QCPOS.md** (architecture, measured lab results, limitations, real-phone test plan). Existing POS untouched except an additive hand-off hook and a `channel` tag on sales (regression-tested identical).

# v5.2.0 — security, correctness, and the "money" layer

**Fixed** card-key saving (never worked for hashed passwords) · double stock deduction · password change without old password · unlimited password guessing · suspended staff still working · unauthenticated domain endpoint · reset-link host spoofing · full-database downloads on login/reset · per-company staff usernames · inconsistent revenue (desktop/mobile/advisor) · fake 0.7–1.4 s loader delay · router error screen · service-worker cache growth · 4-character order refs · iOS WhatsApp pop-up block · invisible e-mail logo · dead 166 KB landing bundle error · expired-session handling.

**Added** server-side order placement with oversell-proof stock · card-payment sweep + webhook · storefront catalog without cost prices · customer order tracking (`/track`) · idle auto-lock · **Money Hub** (`/money`): cash pulse + forecast + stock runway, "Owe me" credit ledger with WhatsApp reminders, **Credit Passport** — signed, tamper-evident sales statement anyone can verify at `/verify`.

Tests: `tests.zip`.

# QuickCart — what changed in this build

**Brand & look**: new open-C / open-Q logo (nav, footer, admin, backend, favicons, app icons, OG image); black/white loading screen; orange/navy brand layer removed; every public page, dashboard, POS and storefront uses the same white/black Geist style with checked text contrast.

**Backend console** (`/backend`): Inbox (account requests, package requests, contact messages, support tickets) · Owners & features (one switch per feature, saved instantly) · Subscriptions · Support (change the support phone/email/WhatsApp once — it updates the site and every dashboard).

**Features** (`assets/qc-industry.js`): Hotel, Hospital (+ pharmacy selling), Lounge & Bar, Services, Security & Fraud cases, Outlets & Sync — each self-contained with its own staff, roles, attendance and payroll, payments (cash/card/transfer/split) and printable receipts. Receipt store name is editable; "Powered by QuickCart" always prints.

**Other**: POS advanced filter fixed · export format picker (Excel, CSV, PDF, JSON, Sheets text) · invoice forms change per document type · feature switches also control Outlets & Sync · staff and owner permission storage separated (`qc_ent` vs `qc_modules`).

**Single backend**: the old "🛠 Backend" tab inside the dashboard (assets/admin-tools.js) was removed. The sidebar item now opens `/backend` (backend.html + api/console.js) — the only backend. `api/platform.js` + `assets/platform.js` stay: they are the runtime config every dashboard reads, not a second UI. Service-worker cache bumped to v14 so browsers drop the old copy.

**Paystack removed everywhere**: no Paystack keys, buttons, wording, scripts or server code remain. Customers pay by bank transfer, Moniepoint/Monnify, OPay, Flutterwave or POS terminals (Moniepoint/OPay). Removed: `api/paystack.js` (the plans list now comes from `/api/plans`), the Paystack provider in `api/gateway.js`, `api/terminal.js` and `api/webhook.js`, the Paystack public-key box and "Pay Now (card)" checkbox in the dashboard, the Paystack card checkout in the store (`assets/shop.js`), and all public-page text (landing, FAQ, features, how-it-works, privacy, terms). Bank-account details stay, still locked with the owner's password. A store that had saved Paystack as its gateway is shown as "not set up" until it picks another.

**Modules no longer mix between owners**: the browser keeps a copy of the signed-in account's modules (`qc_ent`). That copy is now stamped with whose it is (`qc_ent_for`) and ignored if it belongs to anyone else; every login/refresh overwrites it; if another tab signs in as a different account this tab reloads. Staff are stamped as `owner/username`.


---

## Owner isolation, feature-level plans, module sidebar

**Nothing mixes between owners on one browser any more**
- `qc-db.js` now has a session guard (`QCSess`). If another tab signs in as a different owner/staff (or signs out), every other open tab stops reading/writing the database immediately and reloads as the new account.
- Browser-saved data is now stored per account (`qc_outlets_c:<owner>`, `qc_pos_c:<owner>`, `qc_pos_q:<owner>` offline sales, `qc_pos_lq`, POS price level/profile, stock-count threshold, affiliate links). Before, these were shared, which is why one owner's outlets showed up on another.
- POS drops a saved outlet that isn't one of the signed-in account's outlets; the page editor always uses the signed-in owner.
- Offline sales saved under the old shared key (`qc_pos_q`) are left untouched and are NOT synced into any account.

**QuickCart Core is no longer default; every feature is switchable and priced**
- `assets/qc-catalog.js`: Core, Hotel, Hospital, Lounge & Bar and Services now list features as objects `{id, name, price, panels/roles/tab}`. Default prices add up to the old module prices.
- Per owner (Backend → Owners → Modules & features): a switch for every module and every feature, plus a price box per feature. Stored in `config.features` / `config.featurePrices`. Totals, subscriptions, MRR and invoices use them.
- Dashboard, POS, staff roles, hotel/hospital/lounge/services tabs and the orders/products/inventory exports all obey the switches. Dashboard, Settings and Help come with every account.
- An owner with no modules is stored as `entitled: ['none']` (Firebase drops empty lists, which used to turn into "everything on").
- Pricing and signup pages let visitors tick individual features; their choice arrives on the lead and pre-fills "Register client".

**Module sidebar**
- Hotel, Hospital, Lounge & Bar and Services now list their features down the left sidebar under the module when it is opened (the tab strip stays on phones).

## v3 — categories, sources and banks are the owner's own
- Product form: no preset categories. Owners create their own ("➕ Add new category…" or 🗂 Manage categories: add / rename / emoji / subcategories / delete). Saved to the same list the Store Builder, Page Editor, POS filters and storefront use.
- Product source: no Jumia/Konga/Slot. "My Store" plus any source the owner adds. Affiliate page: owners add any store with their own tag/parameter.
- Payments: any local bank or wallet account can be added (dashboard Settings and POS Settings). Card machine field accepts any bank. OPay/Moniepoint named only where their gateway/terminal keys are entered.

## v16 — owner-defined categories, sources and bank accounts
- Product form: no preset categories. Owners create their own (dropdown "Add new category…" or 🗂 Manage categories). Shared with Store Builder / Page Editor / storefront.
- Product source: no preset Jumia/Konga/Slot. Owners add their own sources.
- Affiliate page: owners add any store with their own tag.
- Payments: owners add any local bank/wallet account (dashboard + POS); copy no longer favours specific banks.

## v4 — Mobile app layer
Phones and tablets now get an app-style layout (bottom tabs, More screen, POS sale sheet, install icon).
Desktop unchanged. See the APP-LAYER.md section of SETUP.md.

## v5 — OPay-style mobile app design
New app Home (hero card, icon grid, recent orders), icon-grid More screen, no sideways scrolling anywhere on phones. Desktop unchanged.


<!-- ══ UPGRADE-NOTES.md ══ -->
# Upgrade notes — v5.1 → v5.2

## Do this when you deploy
1. **Redeploy** (new API actions, new pages `money.html`, `track.html`, `verify.html`).
2. **Publish `database.rules.json`** *after* setting `QC_SECURE_DB=1` and `FIREBASE_DB_SECRET` in Vercel. Rules now:
   - browsers can no longer create orders or change stock (the server does it: `/api/checkout` action `place`);
   - `users/<owner>/products` is no longer publicly readable (the storefront reads `/api/checkout?action=catalog`, which hides cost price);
   - shoppers can still read one order by its reference (order tracking).
3. In **Moniepoint/OPay**, set the notification (webhook) URL to  
   `https://YOUR-DOMAIN/api/checkout?action=webhook&o=YOUR_USERNAME`  
   It is only a nudge: the server re-checks with the provider, so forged calls change nothing.
4. Set `APP_URL` (reset e-mail links) and keep `QC_ENC_KEY` secret (it also signs Credit Passport codes — changing it invalidates old statements).
5. Every logged-in session is checked against the account on the server. Users who change their password are signed out on other devices; suspended staff lose access immediately.

## Behaviour changes
- Saving payment keys now needs: logged-in owner session **and** the account password (rate-limited).
- Staff usernames are unique per company, not globally.
- "Revenue" everywhere = paid sales only (not cancelled / declined / refunded / failed / pending / awaiting payment).
- Order references are 8 random characters (were 4).

## Known remaining items
- Move per-product cost out of the product record if you also want it hidden from the owner's *own* public data path in open mode.
- `_src/` (unbundled storefront/landing source) is not in this zip; storefront fixes were applied to the built bundle `assets/shop.js`.

## QC POS (v5.2.1)
- Publish `database.rules.json` again (adds an index on `orders.channel`). The `qcpos` data is owner-only through the existing `$owner` rule.
- The camera requires **https**. `vercel.json` already allows it (`Permissions-Policy: camera=(self)`), and the router iframe has `allow="camera"`.
- Nothing to configure; no new environment variables or API keys.


<!-- ══ QCPOS.md ══ -->
# QC POS — Quick Camera Point of Sale  (v5.2)

An **additional** POS: a cashier opens QC POS on an ordinary phone, starts the camera, moves it across products, and recognised products land in a cart; checkout is handed to your **existing POS** unchanged. Everything below was built and tested in this repository; where something could not be tested here it says so.

## 1. Architecture assessment (what existed, what was reused)
| Area | Found | Used by QC POS |
|---|---|---|
| Frontend | Static HTML pages + vanilla JS; a router (`index.html`) loads each page in an iframe; React only for storefront/dashboard bundles | New page `qcpos.html` + two plain-JS files; same router/login/menu |
| Backend | Vercel serverless functions (`api/*`) | **None added** — QC POS needs no new endpoint |
| Database | Firebase Realtime Database (JSON tree, **no SQL schema**). Business data under `users/<owner>/…` | New subtree `users/<owner>/qcpos/*` only |
| Auth / multi-tenant | Signed session tokens; DB namespace per owner (`QCDB.base()`); rules `auth.owner === $owner`; permissions `QCDB.can('POS')` | Same namespace, same permission check |
| Products / images / stock | `users/<owner>/products/<id>` (`name, price, quantity, image…`) — images are base64 in the record | Read as-is; reference photos are *additional* data keyed by the same product id |
| Existing POS | `pos.html`: `addItem()` (stock rules), `openCheckout()`, `buildOrder()`/`finalizeOrder()` (sale, stock movement, receipt), cash/card/transfer/split/local providers, offline queue | **Reused entirely** via a hand-off (section 8) |
| Taxes / branches | The existing POS cart has **no tax calculation** and outlets are a label (`qc_outlet`); there is no warehouse model | QC POS adds none; outlet is carried into the session record |
| Tests | None existed | `tests/` harness (real API handlers + Firebase emulator + Chromium) |

## 2. What was built
Screens: dashboard · camera scanning (live preview, Start/Pause/Resume/Stop, camera switch, flashlight, status pill, objects-in-view, cart total, recent items, manual search, view cart, optional barcode) · live recognition list · cart · confirmation prompt · checkout hand-off · settings · administration (products & images, performance, corrections, recognition history, sales & receipts). Menu entry **QC POS** sits beside *POS Terminal*; route `/qcpos`.

## 3. Computer-vision architecture (`assets/qcpos-vision.js`, 100% on-device)
`camera frame → (unchanged-frame skip) → detect → describe → match → decide → track → event`
* **Detect** — background-colour model (mode of the frame, shadow-suppressed) → threshold (½·Otsu, 24–44) → open/close → connected components → merge pieces cut by a counter-coloured label (judged against *original* piece sizes) → projection-valley splitting of touching items.
* **Describe** — 230-dim vector: 2×2 spatial colour histogram + global (Hellinger), 4×4×8 edge-orientation layout, soft aspect ratio; foreground-weighted.
* **Match** — cosine similarity to the merchant's own product samples after subtracting the catalogue's mean appearance; score = best sample per product; margin = lead over the runner-up.
* **Decide** — `auto` (similarity ≥ high **and** margin ≥ margin; stricter `variantMargin` if the runner-up is a variant of the same product family) · `confirm` (≥ low) · `manual` (below low).
* **Track** — greedy association by IoU/centre-distance/appearance; appearance learned only from fully-visible, non-blurred views; decision after ≥3 good frames; one `add` event per physical object; 6 s re-identification memory.
* **Blur / duplicate frames** — per-object sharpness (not whole-frame); unchanged frames skipped only while objects are in view.
* **Plug-in slots** — `setEmbedder()` / `setDetector()` for a neural model; none bundled.

## 4. Recognition technology selected, and why
Selected: the hand-crafted on-device pipeline above. **YOLO-family detectors, DINOv2, CLIP were evaluated on paper only** — this environment has no internet and no model weights, so none could be downloaded, run or benchmarked, and I will not quote accuracy for them. Reasoning (approximate, from public model cards, *not measured here*): a YOLO-nano detector (~6 MB) and a MobileNet-class embedder (~5–15 MB) are realistic on mid-range phones via ONNX/WASM; DINOv2-small and CLIP ViT-B are ~90–350 MB and heavier. A neural embedder is expected to separate look-alike packaging and cluttered shelves **better** than this pipeline; the current choice wins on cost (no hosting/inference bill), privacy (no frame leaves the phone), offline use and zero setup, and is honest about its limits (section 15). Recommended next step: add a small ONNX detector/embedder behind `setDetector/setEmbedder`, re-index, and re-run `tests/qcpos/` to compare.

## 5. Database changes (Firebase RTDB — no migrations needed)
New under `users/<owner>/qcpos/`: `settings` · `profiles/<productId>` `{v,sig,n,images,samples{…q}}` (recognition profile; Int8-packed vectors) · `refimages/<productId>/<id>` (≤480 px JPEG) · `refmeta/<productId>/<id>` · `sessions/<sid>` · `events/<sid>` · `feedback/<id>` (`status: pending|approved|rejected`). Existing records gain two optional sale fields: `channel: 'qcpos'`, `qcposSession`. Rules: `orders` gets `.indexOn: ["channel"]`; `qcpos` inherits the owner-only rule. **Reversal:** delete `users/<owner>/qcpos` and ignore the two order fields.

## 6. Files
Created: `qcpos.html`, `assets/qcpos-vision.js`, `assets/qcpos-app.js`, `tests.zip` → `tests/qcpos/*`, `QCPOS.md`.
Modified (all additive): `pos.html` (hand-off hook + `channel` tag on the sale + `newSale` clears it) · `index.html` (route + protected page) · `assets/qc-money-link.js` (menu item) · `sw.js` (precache, v23) · `database.rules.json` (index) · `tests/` harness emulator (`limitToLast`).
APIs/services added: **none**. Dependencies added: **none** (no npm/pip package ships with the app).

## 7. How phone-camera recognition works
Start scanning → `getUserMedia` (preferred camera, 1280×720) → ~5 frames/s are drawn to a 640 px canvas → engine pipeline (3 ms/frame on the test server; **phones will be slower — measure**) → events drive the cart. Idle counter (no objects for ~5 s) drops to 2 fps to save battery. Nothing is uploaded.

## 8. Checkout, payment, inventory
QC POS **does not** take payment or touch stock. "Open payment" writes `{items:[{k,qty}],sid}` to the user-scoped local key and opens `/pos`; the POS loads, feeds each unit through its own `addItem()` (so out-of-stock and quantity limits apply), opens its normal checkout, and the existing code records the sale, stock movement, payment, receipt and financial entries. The sale carries `channel:'qcpos'`. Returning to QC POS clears the cart only after a sale with that session id exists; otherwise the cart is kept. Abandoning payment creates no sale and deducts no stock (tested); double-clicking *Complete Sale* creates one sale (tested).

## 9. Duplicate prevention / multiple products / identical items
Every physical object gets a track id; **one add per track**, never per frame. Several identical items in view are separate tracks and counted separately (tested: 3× Cola + 2× Water). A product that leaves and returns within 6 s relinks silently if it comes back near where it left, otherwise asks **"Same item or another one?"**. Pause **suspends** tracking so items still in view relink to themselves on resume (a duplicate-add bug found and fixed by testing). Explicit **Add another**, Undo, Remove, ± quantity, Rescan, Clear are all in the cart.

## 10. Variants
No variant schema exists, so a product *family* is inferred from names (`Coca-Cola Zero 50cl` → family + variant + size). When the runner-up is a family member the lead required for auto-add is larger (`variantMargin`), and otherwise the cashier is asked. After the cashier verifies one item, identical-looking items in that sale are matched against that exact view (session memory, never saved). Optional OCR evidence (`V.ocrAdjust`) exists but **no OCR engine is bundled or tested** (Chrome Android `TextDetector` is experimental). Absolute size cannot be recovered from a single uncalibrated view, so 50cl vs 1L vs 2L of the same design is **inherently ambiguous** and is routed to the cashier.

## 11. Feedback and learning
Cashier fixes (wrong product/variant, not recognised, undo, removed item, quantity down) are saved as `pending` feedback with the object's descriptor. **Nothing trains automatically.** The owner approves in *Corrections*; an approved one adds a verified sample to that product. Rejected ones change nothing.

## 12. Tests performed and actual results
**Environment: headless Chromium on a Linux server with a video file as the "camera". No physical phone was used.**
* Regression (all pass): API 73 checks · dashboard/tracking/lock/session 22 · Money Hub 26 · storefront checkout 20 · **existing POS cash sale 8 (same result on the original and the modified build)**.
* **QC POS end-to-end 43/43** (menu entry, indexing, photo upload incl. invalid file, real `getUserMedia` stream, multi-product scan = 3 Cola + 2 Water exactly, 5 adds not per-frame, pause/resume/stop with the device track `ended`, cart actions, held sale, hand-off to the existing POS, abandoned payment, double-click = one sale, correct total/stock, receipt, session marked sold).
* **QC POS resilience/isolation 20/20** (denied permission [simulated `NotAllowedError`], backgrounding releases camera, scanning continues with no network, writes queued then flushed, cart survives reload, all calls stay inside `users/<owner>`, another business sees nothing).
* Not run: flashlight (fake camera has none; control correctly disabled), camera switching (one fake device; control correctly disabled), a real permission prompt, iOS Safari, battery, real packaging.

### Recognition metrics — LABORATORY (synthetic images; not retail performance)
Dataset: 14 registered products incl. a confusable Cola family (50cl/1L/Zero/2L), 3 unregistered products, 6 reference photos each; scenes with tilt, lighting, shadows, occlusion; calibrated on a validation split, reported on a separate test split (140 scenes, 328 matched objects).
* Detection (IoU ≥ 0.5): **precision 81.8 %, recall 84.1 %**.
* Matching, default policy: auto-add precision **99.5 %** (1 wrong of 184) covering **56 %** of objects; 1 of 35 unknown objects auto-added (**2.9 %**); the rest go to the cashier. Top-1 on registered objects **89.8 %**; **Cola variants top-1 67 %** (variant look-alikes, as expected) with **0 wrong auto-adds** among them (the system asks).
* A policy calibrated on the validation split (more coverage) did **worse** on test (96.5 % precision, **22.9 % of unknown objects auto-added**). QC POS therefore lets calibration only make the policy *stricter* than the defaults.
* Latency: 3.3 ms mean / 5.1 ms p95 per scene on the server CPU. **Not a phone figure.**
### Tracking — 6 development sequences (tuned on) and 20 fresh held-out sequences (never tuned on)
* Development: all 6 produced the exact cart (identical items, return, variants, unknown, sequential).
* **Held-out (20 sequences, 60 objects, 58 registered): 14/20 carts exactly right; 52/58 registered objects counted (6 missed); 0 duplicate adds; 1 wrong-product add; 0 phantom adds; 0 unknown products auto-added; 0.40 cashier questions per object.** (A first held-out run exposed a real bug — adjacent items merging into one blob — which was fixed; that set was then retired and the figures above are from a fresh one.)

## 13. Security
Owner-namespace isolation (verified by network capture); recognition data written only under `users/<owner>/qcpos`; uploads limited to JPG/PNG/WebP ≤ 8 MB and recompressed; staff cannot open administration or change settings (UI-enforced; **not browser-tested with a staff login**); no keys or credentials added.

## 14. Starting it
Deploy as usual (Vercel, **https required** for the camera). Log in → *QC POS* in the menu → **Product images & indexing → Index all** → add 2–3 photos (front/back/side) for look-alike products → *Start scanning*. Run the tests: see `the README inside tests.zip` (`python3 tests/qcpos/gen_dataset.py`, then `bench.py`, `t_qcpos.py`).

## 15. Known limitations (please read)
1. Assumes products are separable from a fairly **plain counter**; cluttered shelves, glass reflections, hands covering items, and items **touching** will under-count (the measured misses). A neural detector is the upgrade path.
2. Look-alike variants (same design, different size) cannot be told apart reliably from one camera view → asked, by design.
3. Identical items that leave and re-enter cannot be re-identified with certainty; moved/rearranged identical items may prompt "same or another?".
4. Similarity values are **not** probabilities. Lab numbers above do not predict real-shop accuracy; measure with the protocol below.
5. Recognition runs on the main thread; on slow phones lower "scans per second". No server inference, hence no hybrid mode.
6. Camera access needs https and a user gesture; iOS/Android behaviours of the flashlight and camera switch are unverified.
7. Taxes/warehouses: the existing POS has none, so QC POS has none.
8. The leave-one-out calibration needs ≥2 photos per product; with one photo it correctly refuses.

## 16. Testing on a real phone (please do this before relying on it)
1. Deploy to an https URL; log in on the phone; add the app to the home screen (optional).
2. Index your real products with 2–3 real photos each, under your shop's lighting.
3. Camera: tap Start → allow the permission prompt (note the wording); verify the pill shows *Camera on*; Pause/Resume/Stop; background the app and return; switch camera; flashlight (Android Chrome only).
4. Accuracy: take 30–50 real items, scan each alone, then in groups of 3–6, repeated 3 times; count wrong auto-adds, misses, questions per item. Check *Performance* and *Corrections* in admin afterwards.
5. Check battery drain over 10 minutes of scanning; lower scans/second if hot.
6. Complete a few real sales through checkout (cash and transfer) and confirm stock and receipts.


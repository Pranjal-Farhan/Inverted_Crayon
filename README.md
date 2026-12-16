# Inverted Crayon

Streetwear storefront + admin, built from the [Build Specification v1.0](.) — Next.js 16 (App Router), TypeScript, Tailwind v4, Prisma 7 / PostgreSQL.

**This is the quickstart.** For the full architecture — every model, every route, every server action, how they connect, and the design philosophy behind all of it — see **[ARCHITECTURE.md](./ARCHITECTURE.md)**.

## Stack

- **Framework**: Next.js 16 (App Router, Turbopack, Server Actions)
- **Database**: PostgreSQL via Prisma 7 (`@prisma/adapter-pg` driver adapter)
- **Styling**: Tailwind CSS v4, design tokens in `src/app/globals.css` matching Build Spec §02–§04
- **Auth**: Signed JWT session cookies (`jose`) — separate admin and customer sessions. Email/password always works; Google sign-in works too once you add OAuth credentials (see "Google sign-in setup") — until then the buttons bounce back with a clear message instead of erroring. Admin/staff accounts can additionally turn on TOTP two-factor authentication (Google Authenticator-compatible) from `/admin/settings` → Security.
- **Payments**: **cash on delivery is the only payment method**, in every shipping zone and for every order including preorders (nothing is captured online for a preorder either — see "Preorders" below). There are no payment settings. The bKash/SSLCommerz integration code is still in the repo (`src/lib/payments/*`) but unreachable — checkout never offers it and `placeOrder()` rejects it.
- **Emails**: Every "send" always writes to an outbox first (`EmailLog` at `/admin/emails`); connect your official mailbox (SMTP) or Resend (see "Email setup") and it also actually sends. What each message says is editable at `/admin/templates`. See "Emails" below and `src/lib/notifications.ts`. (Text-message/SMS sending has been switched off — see "SMS is switched off".)
- **Image hosting**: Product photos, the CMS logo, and hero images upload to ImgBB when `IMGBB_API_KEY` is set. The database stores the returned CDN URL instead of Base64 or local files.

## Getting started

```bash
npm install

# copy and fill in .env — needs a running Postgres instance
cp .env.example .env

npx prisma migrate dev   # creates tables
npx prisma db seed       # seeds catalog, orders, admin/customer test accounts

npm run dev              # http://localhost:3000
```

### Test accounts (from seed)

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@invertedcrayon.com` | `StandOut123!` |
| Staff | `staff@invertedcrayon.com` | `StaffPass123!` |
| Customer | `rex@example.com` | `Password123!` |

Admin panel: `/admin/login`. Customer account: `/account/login`.

These passwords are only ever used for a database on your own machine. The seed refuses a database anywhere else unless you set `ALLOW_REMOTE_SEED=true` — and then it needs your own `ADMIN_PASSWORD` and gives the demo staff/customer logins random passwords, printed once.

## Going live: third-party integrations

Everything below is fully wired in code and falls back to a safe mock when its env vars are unset — local dev needs none of this. Add credentials to `.env` (see `.env.example`) to switch each one on for real:

| Feature | Env vars | Where to get them |
| --- | --- | --- |
| Google sign-in | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Cloud Console → OAuth client. Authorized redirect URI: `<your-site>/api/auth/google/callback` |
| bKash payments | `BKASH_APP_KEY`, `BKASH_APP_SECRET`, `BKASH_USERNAME`, `BKASH_PASSWORD`, optional `BKASH_BASE_URL` | bKash merchant/PGW onboarding. Defaults to bKash's sandbox host |
| Card / mobile banking | `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, optional `SSLCOMMERZ_SANDBOX=false` for production | SSLCommerz merchant account. Sandbox credentials work against the sandbox host by default |
| Real email delivery (your own mailbox) | `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, optional `SMTP_PORT` (default 465), `SMTP_SECURE`, `EMAIL_FROM` | Your mailbox's SMTP details — for Gmail, `smtp.gmail.com` and an app password. See "Email setup" below |
| Real email delivery (Resend) | `RESEND_API_KEY`, `EMAIL_FROM` | resend.com — needs a verified sending **domain**; can't send from a `@gmail.com` address. Ignored if SMTP is set |
| Image hosting | `IMGBB_API_KEY` | imgbb.com — create an API key in your account settings |
| Payment-gateway callback URLs | `SITE_URL` (e.g. `https://yourstore.com`) | Recommended in production so callback URLs are stable and correct behind any proxy; without it the app derives the origin from request headers |

Google sign-in for **admin and staff accounts** only ever logs in to an account that already exists (matched by email) — it never self-registers a new admin, so there's no privilege-escalation path from someone else's OAuth login. Customer sign-in, by contrast, creates a new customer account on first login, same as registering with a password — but it never attaches to an existing account that has a password (that customer logs in with their password; see "Security" below).

## Deploying to a real server

- **`SESSION_SECRET` is required in production** — the app refuses to start without it (`src/lib/session.ts`) rather than silently signing session cookies with a well-known fallback. Generate one with `openssl rand -base64 48`.
- **`DATABASE_URL`** must point at your production Postgres (managed providers' `?sslmode=require` connection strings work as-is). The app also refuses to start without it.
- **Don't run `npx prisma db seed` against production** — it's a demo dataset with known test-account passwords (see the table above). It refuses to run when `NODE_ENV=production` unless you set `ALLOW_PRODUCTION_SEED=true`, and refuses any database that isn't on your machine unless you set `ALLOW_REMOTE_SEED=true` plus your own `ADMIN_PASSWORD`. Run `npx prisma migrate deploy` to apply the schema instead, then create your real admin user by hand.
- **Admin/customer login lock out after 5 failed attempts** for 15 minutes per account (`src/lib/login-lockout.ts`), behind per-IP rate limits and an atomic per-account attempt budget (see "Security" below).
- **Security headers** (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, a locked-down `Permissions-Policy`, HSTS, and a narrow CSP: `frame-ancestors 'none'; object-src 'none'; base-uri 'self'`) are set for every response in `next.config.ts`, which also turns off the `X-Powered-By` header.
- **Checkout is safe under concurrent load**: stock decrements and coupon redemptions use guarded atomic updates inside the order transaction (not read-then-write), so two simultaneous checkouts for the last unit of stock (or the last use of a limited coupon) can't both succeed — one gets a clear "not enough stock" / "code fully redeemed" error instead of silently overselling.
- **Product photo uploads use ImgBB** when `IMGBB_API_KEY` is configured (up to 20 images per product). The homepage logo and hero-carousel uploads under `/admin/content` use the same ImgBB integration. Existing Base64 or legacy local-file URLs remain readable, but new uploads are stored as CDN URLs.

## Quiet spells: a sleeping database

Managed Postgres hosts (Neon, Supabase and similar free tiers) suspend a database that has been idle, and the first visitor afterwards used to meet a hung or failed page while it woke up. Three things now deal with that:

1. **The database connection limits and retries itself** (`src/lib/db-resilience.ts`). Each connection attempt is cut off after **7 seconds** (including the database's start-up handshake, so a database that accepts the connection but never answers can't hang a page) and is retried up to **3 times** with short pauses. Only "couldn't get a connection / the database isn't up yet" failures are retried — those happen before any SQL is sent, so a query is never run twice; wrong passwords and errors inside a query show up immediately. A database that wakes in under ~20 seconds is absorbed silently; a visitor just waits a moment. Tune with `DB_CONNECT_TIMEOUT_MS` (500–60000) and `DB_CONNECT_ATTEMPTS` (1–6) if your host needs it; the defaults suit most. Each retry is logged as `[db] connection attempt n/3 failed …`, so the Vercel logs show when this is happening.
2. **A friendly retry page** replaces the bare "server error". If a page still can't be built, the visitor sees **"Warming up…"** in the shop's style (the site header stays on storefront pages), a countdown, and the page **retries by itself** after 3, 5, 8, 12 and 20 seconds and recovers without a click once the database is back. After those tries it says "Still waking up" and offers a **Try again** button. The admin panel gets the same behaviour with admin wording, and stays signed in.
3. **A periodic ping keeps the database awake.** `/api/health` runs a trivial query and answers `{"ok":true}` (or `503` when the database can't be reached). The GitHub Action `.github/workflows/keep-database-awake.yml` runs **every 5 minutes, 07:00–23:55 Bangladesh time** (free: the repository is public) and touches the database. **It needs one repository secret before it does anything useful** — Settings → Secrets and variables → Actions → *New repository secret*:
   - **`DATABASE_URL`** *(simplest)* — the same Postgres connection string the site uses (Vercel → Project → Settings → Environment Variables). The job runs `select 1` against it directly, so it doesn't depend on the website, Vercel's login protection or Cloudflare.
   - *or* **`VERCEL_PROTECTION_BYPASS`** — if the site is reached through Vercel and the project has **Vercel Authentication** on (visitors are sent to a Vercel login page), an anonymous ping never reaches the app. In Vercel → Project → Settings → Deployment Protection → *Protection Bypass for Automation*, create a secret and store it here; the job then calls `/api/health` with it. It targets the project's `vercel.app` address by default; set the repository **variable** `SITE_URL` if the site lives on a custom domain (and make sure Cloudflare isn't challenging GitHub's requests).

   Without either, the job still tries the site anonymously and, when it is turned away, writes a yellow warning on the run saying exactly why and what to add (see the Actions tab; **Run workflow** lets you test it by hand). It never fails the run, so an outage doesn't send an e-mail every five minutes. A second, **daily** call to `/api/health` comes from Vercel Cron (`vercel.json`) as a safety net — Vercel's free plan only allows daily crons, and GitHub switches scheduled workflows off after 60 days without repository activity.

   The window is deliberately daytime-only: providers that bill by compute time (Neon's free allowance) would otherwise be kept running all night. For round-the-clock pings change the cron in the workflow to `*/5 * * * *`. Any uptime monitor pointed at `/api/health` works as well or instead.

## Project structure

```
prisma/schema.prisma          data model (§10 of the spec, extended)
prisma/seed.ts                catalog + orders + accounts seed
src/app/(storefront)/         public site — home, PLP/PDP, cart, checkout, account, legal
src/app/admin/                admin app — dashboard, orders, products, CRM, emails, settings
src/actions/                  server actions (checkout, admin CRUD, auth, mail-triggering events)
src/components/                brand, ui, layout, storefront, admin component libraries
src/lib/                      domain logic — tag/pricing derivation, cart, sessions, settings, mail
```

## Build phases

Both P1 (launch-critical) and P2 (fast-follow) from the spec's §13 checklist are implemented in full, including every item originally listed but not elaborated on in the page-by-page spec (lifecycle emails, staff roles management):

- **P1**: design system, storefront browse/PDP, cart → guest checkout → confirmation → track order, admin dashboard/orders/products/categories/settings (including the message Templates page), all legal/utility pages.
- **P2**: customer accounts (register/login/orders/returns/wishlist/back-in-stock — guest orders auto-claim on registration), drops/collections landing, lookbook, live search suggestions, a "recently viewed" rail, a swipeable multi-image PDP gallery, admin CRM/discounts/content CMS/analytics/staff-roles CRUD, and the full lifecycle email set (order confirmed/shipped, back-in-stock, newsletter welcome, contact acknowledgement, plus notification emails to the brand).

## Homepage CMS

`/admin/content` → **Brand identity**, **Marquee ticker**, and **Homepage hero** panels control, without a code deploy: the logo image (falls back to the drawn monogram + wordmark when unset), brand name, motto (shown in the footer), the scrolling strip's 3–5 headlines (any length), the hero eyebrow/headline/sub-copy/badge text, a hero background color override, the **hero slideshow** (see *Hero images* below), and an on/off switch for the **Featured drop** section. All of it renders live site-wide (the marquee shows on every page, not just `/`) immediately after publishing.

`/admin/footer` → controls the footer's social icons (Facebook, Instagram, WhatsApp only — leave a URL blank to hide that icon) and the text content of the **FAQ**, **Contact**, **Privacy**, and **Terms** pages (headings, intro copy, and — for FAQ/Privacy/Terms — the full question/section list), plus the **Preorder guidelines** shown on product pages (below), each published independently. There is no separate Shipping & Returns page any more; its returns policy now lives inside Terms.

## Homepage "New In" — 20 at a time, load more

The homepage's "New In" grid loads 20 products on first render and a **Load more** button fetches 20 more from `/api/products/new` each time it's pressed, repeating until every active product has been shown (the button then disappears).

## Preorders — "Preorder Now and Our Sales Agent Will Reach Out"

Any size/color becomes a preorder **automatically the moment it sells out** — the size box says **SOLD OUT** and **PREORDER** together, so nobody reads it as in stock. The one exception is a size you've ticked **No preorder** for in that product's editor (the **No preorder** checkbox, per row in the variant table): that one stays plain **SOLD OUT**, with "Notify me", for sizes that won't come back. This covers two cases with one mechanism: a genuinely pre-launch product (every size starts at 0 stock, tag it **Preorder** in the Tags panel too, which adds a Preorder banner to its page) and an ordinary product where one size just ran out (no tag needed — it flashes a "Preorder it and our sales agent will reach out" banner and stays purchasable automatically).

An out-of-stock product is **never dimmed** on the shop: its photo shows at full brightness and the card behaves like any other, with just a small tag in the corner — **Out of stock · Open to preorder** when at least one size can still be preordered, plain **Out of stock** when none can. (On the product page every size box says what it is, in its own colours: **IN STOCK** has a lime outline, **LOW STOCK** a cyan one (some left, but no more than that size's "Low@" number in the product editor — 5 unless you change it), **PREORDER** a dashed yellow one, and **SOLD OUT** a dashed red one with the size crossed out, since it can't be bought. The size you've picked fills solid in its colour, and the line under the buttons — "10 in stock", "Only 2 left", "Out of stock in this size", the preorder note — is coloured to match.) A preorderable product keeps showing its markdown price too.

**Which colours are in stock.** Right above the colour swatches, a line says which colours can be bought — "● In stock: Cyan · ● Preorder: Indigo · ● Sold out: Olive" (just "All colors in stock" when they all are, or "In stock" for a one-colour product). Each swatch also wears a small mark in the same colour — lime = at least one size in stock, yellow = nothing in stock but open to preorder, red = sold out — and a sold-out colour is dimmed and crossed through, so it doesn't rely on colour alone. It looks at all of a colour's sizes together; the size boxes below still show what's left in each size of the colour you've picked.

No advance payment is ever shown to or charged against the customer — the old **Preorder ৳** amount no longer decides anything (it is kept in the database, unused, so a future bKash/SSLCommerz reactivation has a per-unit amount to start from). Every customer-facing surface — the PDP, cart, checkout, order confirmation, email, and the receipt — shows one fixed line instead: **"Preorder Now and Our Sales Agent Will Reach Out."** At checkout, a cart with a preorder item shows a blinking golden "Preorder" tag beside the "CHECKOUT" heading, a **"Preorder Process"** step with that fixed line, and the submit button reads **PreOrder** instead of Place order.

**Preorder guidelines button.** Whenever a preorder size is picked on a product page, a **Preorder guidelines** button sits right under the Preorder button (a dashed yellow button the width of the quantity + Preorder row). Tapping it opens a pop-up with your guidelines — numbered, each with an optional heading, line breaks kept, scrolling inside the pop-up if they run long, closable with ✕, "Got it", Escape or a click outside. You write them in **Admin → Footer → Preorder guidelines** (admin accounts): a tick-box to show or hide the button, the button's label / pop-up heading (default "Preorder guidelines"), and a list of guidelines (add or remove rows, up to 20; headings up to 80 characters, each guideline up to 1,500). Publishing shows the change on every product page straight away. Until you publish your own, a short starter text is shown that only says things that are true today (the size is sold out, a sales agent will reach out to confirm, cash on delivery with nothing charged online) — replace it with your real preorder policy (timing, changes, cancellations). The button never appears on in-stock sizes or on sold-out sizes with **No preorder** ticked.

**Preorders taken by hand.** A preorder doesn't have to come through the website. In **Finance → Sales → Record a sale made outside the website** (and when editing such a sale), the product box lists a sold-out size that is open to preorder with a yellow **preorder** — typing "preorder" finds them all — and you sell it like any other. The sale is saved as a preorder: its line says **preorder**, the order carries the **PREORDER** tag, the receipt and emails carry the fixed preorder line, and **no stock is taken**, so the count stays at 0 and nothing is put back if you later delete, cancel or refund the sale. One sale can mix both: the in-stock products take their stock, the preorder ones take none, and the message after saving says which. When the stock does arrive, editing the sale leaves its preorder lines as preorders (it never pulls stock behind your back); raise the quantity, or add the size again, and it is then treated as an ordinary in-stock sale. The other way round holds too: a sale that already took stock for a size stays an ordinary sale even if that size has sold out since — changing its note or address never turns it into a preorder or puts units back on the shelf. A sold-out size with **No preorder** ticked can't be sold at all — the form says it is sold out, and saving is refused until you turn preorder on for that size or restock it. If you tick *Email the customer*, they get the same **Preorder placed** email a website preorder sends (see *Preorder emails* below).

> **bKash / card checkout is currently commented out.** `CheckoutView.tsx` only ever offers **Cash on delivery**, and `placeOrder()` rejects a direct `BKASH`/`SSLCOMMERZ` submission server-side too — both reversibly, pending re-enabling. COD works for every cart, preorders included.

## Delivery fee — set for the store, or per product

The **standard delivery fee** is set in `/admin/settings` → **Delivery** (admin only): one box for **Inside Dhaka** and one for **Outside Dhaka** (৳60 and ৳120 until you change them; enter 0 for free delivery in an area). It is what a customer pays at checkout for the area they pick, it is added to the order total, and it shows on the receipts, the PDF and the emails' text receipt as the **Delivery fee** (not "Shipping"). Orders already placed keep the fee they were charged. A single product can have its own fee, in its editor: **Delivery fee ৳ (Inside/Outside Dhaka)** — the real cost to ship an item genuinely varies product to product; a box left blank uses the standard fee (shown as the placeholder in the box). When a cart mixes several products with their own charges, the highest applies (they ship together as one shipment); `resolveShippingCost()` (`src/lib/shipping.ts`) is the one place both the checkout page and the server's actual charge compute this from, so the number shown always matches what's billed.

## Email setup (sending from your official mailbox)

The site sends from, and your team's notifications go to, your official mailbox. Two things are involved, and they are separate:

1. **Where notifications and replies go** — the **email** in `/admin/settings` → Store. Set it to the official address.
2. **Which account sends the mail** — connected with environment variables on the server (never stored in the database).

**Using a Gmail / Google Workspace address (recommended to start):**

1. On the official Google account, turn on **2-Step Verification** (Google Account → Security).
2. Create an **app password**: Google Account → Security → 2-Step Verification → **App passwords** (or open myaccount.google.com/apppasswords). Name it "Inverted Crayon site" and copy the 16-character password. Use this — **not** the account's normal password.
3. In your hosting (Vercel → Project → Settings → Environment Variables) add:
   - `SMTP_HOST` = `smtp.gmail.com`
   - `SMTP_PORT` = `465`
   - `SMTP_USER` = the official Gmail address
   - `SMTP_PASS` = the app password
   - optionally `EMAIL_FROM` = `Inverted Crayon <the official address>` (without it, the mail goes out as the store's name from `SMTP_USER`)
4. **Redeploy** (environment changes only apply to a new deployment).
5. Open `/admin/emails`: the **Email delivery** panel should say **LIVE** with the sender. Use **Send test email** to send one to yourself — if something is wrong (a wrong password, an unreachable host) it says exactly what.

From then on every email shows **SENT** or **FAILED** (with the mail server's reason) in the outbox, and customers' replies to order emails land in the official mailbox. An order is never held up or lost because mail failed — the failure is just recorded. Gmail allows roughly 500 recipients a day (about 2,000 on Workspace), plenty for a small store; the messages also appear in the mailbox's **Sent** folder.

**PDF receipts on order emails.** Every order-related email — to the customer (order confirmed, order shipped, cancellation request received, order cancelled) and to the official address (new order, new pre-order, shipping/refund updates, delivered, cancellation request, return request) — carries the order's receipt as an attached PDF named `Receipt-<order number>.pdf`: the same layout as the printable receipt at `/admin/orders/<id>/receipt` (items, coupon / free-delivery line, shipping, total, ship-to). It is generated on the server at send time, so it always reflects the order's current status. Bangla names and addresses and the ৳ sign are supported (Noto Sans + Noto Sans Bengali are bundled in `src/assets/fonts/`). If a receipt ever can't be generated, the email is still sent without it. Attachments are listed under each message in `/admin/emails` (📎).

**Using a domain mailbox** (e.g. `hello@yourdomain.com` on cPanel, Zoho, Outlook…): the same variables, with that provider's SMTP host/port/username/password. **Resend** is an alternative if you'd rather use an API service, but it needs a verified domain and cannot send from a `@gmail.com` address.

## Google sign-in setup

"Continue with Google" appears on the customer login/register pages and the admin login page. It does nothing until the site has a Google OAuth client:

1. Go to [Google Cloud Console](https://console.cloud.google.com/) → create (or pick) a project → **APIs & Services → OAuth consent screen**. Choose **External**, fill in the app name (Inverted Crayon), your support email and developer email, and save. The default scopes (`openid`, `email`, `profile`) are all it uses. While the app is in **Testing** only the Google accounts you list as test users can sign in — click **Publish app** when you're ready for everyone (this basic sign-in needs no Google review).
2. **APIs & Services → Credentials → Create credentials → OAuth client ID** → application type **Web application**. Under **Authorized redirect URIs** add exactly `https://<your-domain>/api/auth/google/callback` (and `http://localhost:3000/api/auth/google/callback` if you test locally). If the site is reachable on more than one domain (e.g. a `.vercel.app` address as well as your own), add each one.
3. Copy the **Client ID** and **Client secret** into the server's environment as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (Vercel → Project → Settings → Environment Variables), set `SITE_URL` to your public address (e.g. `https://yourdomain.com`, no trailing slash), then redeploy.
4. Try "Continue with Google" on `/account/login`. A new customer account is created on first sign-in; a customer who already registered with the same email is linked to it (Google must have verified that email).

**Admin and staff** can also sign in with Google, but only into an account that already exists with the same email (add it under Settings → Roles first) — it never creates an admin. If that account has two-factor authentication on, the authenticator code is still asked for afterwards.

## SMS is switched off

Text-message sending has been taken out of the app for now: no texts are sent or recorded, the `/admin/sms` page and the SMS tab in Templates are gone, and there are no SMS settings. The old `SmsLog` table and its rows are left untouched in the database, and the code is in git history (commit `ce02f89`) if SMS is wanted again.

## Customers (admin)

`/admin/customers` lists everyone who has ordered — **registered customers and guest buyers** (people who checked out without an account) — with their full personal details (name, email, every phone number, addresses, sign-in methods, notes) and their orders split into **current** (still in progress) and **past** (delivered, cancelled, refunded, returned), each with the items. Use the **Everyone / Registered customers / Guest buyers** tabs and the search box (name, email, phone, address, order number, product, amount or date). "Open full profile" gives the complete page for a person. A registered customer's orders placed while logged out (same email) are included and tagged "guest checkout".

## Order tracking — admin, account, and public

Every order gets a unique number at checkout (`generateOrderNumber()`, retried on the rare collision) and is visible from three places:

- **Admin** (`/admin/orders`) — every order, chronologically, regardless of who placed it. Each one's **Customer** panel shows "HAS ACCOUNT" with a link to that customer's CRM record, or "GUEST ORDER — NO ACCOUNT" with just what they typed at checkout. Every order is at one of four **stages** — **Placed → Shipped → Out for delivery → Paid** — and its page has a button for each: pick the stage it is at (any of them, forwards or back, to correct a mistake), type the courier and tracking ref for Shipped / Out for delivery, and press **Move to …**. The customer is emailed about every change (the **Email the customer** box is ticked by default — untick it to skip one). **Record advance** notes an advance the customer paid (amount, how, a reference): the order then shows **Advance paid ৳500 · Balance due ৳1,950** in the admin, on the receipt, on the customer's own pages and in the emails (**Change** / **Remove** fix a mistake). Every change is listed under **History** (who, when, whether the customer was emailed) and the emails sent are listed under **Emails to the customer**. The stages are labels over the `OrderStatus` enum (`src/lib/order-stages.ts`, `src/lib/order-status.ts`): Placed = PENDING (older orders may say PAID / PROCESSING), Shipped = SHIPPED, Out for delivery = OUT_FOR_DELIVERY, Paid = DELIVERED (delivered, and the money is in); CANCELLED / REFUNDED / RETURNED are the endings that aren't a sale and are not stages. *(Before the stages existed these read **Not Cleared Yet**, **Sent For Delivery** and **Delivered**.)*
- **Customer account** (`/account/orders`) — every order the logged-in customer has placed, with date/total/status. Clicking one opens its own page: every item (size, color, qty, line total), each title linking to that product's page, and a plain-English status line — "Your Order Has Been Placed…", "…Shipped…", "…Out For Delivery…", "…Delivered And Paid…" — above a four-step progress graphic (Placed · Shipped · Out for delivery · Paid), with the advance paid and the balance still due on delivery when there is one.
- **Homepage "Track your order"** (`/order-status`) — paste an order number, no login needed, and see that order's items/status/total. Deliberately shows **only** that order's contents: no email, phone, name, or address, since a bare number doesn't prove it's actually yours — just enough to answer "where's my stuff." Full details (exact delivery address, etc.) are only ever shown on the logged-in account view above, which checks session ownership first.

**Checking out while logged in prefills the form from your account** — email, phone, full name, and (if you've saved one) your default address, with the page reading "Returning customer · `<you>`" instead of "Guest checkout." Every field stays editable; this only changes what the form starts with, not how `placeOrder()` processes it (it already linked the order to your account either way).

## Emails

Every message the site sends is one entry in `src/lib/message-templates.ts`, sent through `src/lib/messages.ts`; *when* each goes out is defined in one file, `src/lib/notifications.ts`. Messages are mocked by default (every "send" lands in the `/admin/emails` outbox) and switch to real delivery once an email provider (SMTP or Resend) is set (see above).

**To customers — email:** order placed (confirmed), order shipped, order out for delivery, order paid, advance received, cancellation request received and order cancelled (all with the PDF receipt attached), back in stock, newsletter welcome, contact-form acknowledgement. The four stage emails go out as an order is moved between stages — each move sends the message for the stage it lands on (putting an order back to Placed sends the confirmation again) unless "Email the customer" is unticked. If one didn't go out (unticked, the message switched off, or no address on the order at the time), **Email the customer about this stage again** on the order page sends it without changing the order.
**To the brand — email** (always to the address in Settings → Store): contact messages, new orders and new pre-orders (with the full receipt, customer details and admin links), order updates (a stage change, an advance recorded or removed, a refund), order paid, cancellation requests, return requests, new account registrations, login lockouts (customer, admin and staff — once, when the lock trips), and "notify me" sign-ups. Every order-related brand email (everything about a specific order) also carries the PDF receipt.

**Templates (`/admin/templates`)** lists every message in two tabs (emails to customers, emails to the brand) as editable boxes: change the body text, drop in `{placeholders}` (order number, items, receipt, customer details, `{paymentSummary}`, `{advancePaid}`, `{balanceDue}`…), see a live preview, switch a message off, or reset it to the default. Recipients are fixed, and so are subjects — except for the order emails to customers, whose subject you can change too.

**Order emails (`/admin/content` → *Order emails*, admin only)** — the section of the Content CMS for the emails customers get as their order moves along: placed, shipped, out for delivery, paid, advance received, cancellation request received, cancelled. Each is a folded card: open it to change the **subject** and the **message** (tap a placeholder to drop it into whichever you last clicked), see the preview with sample data, switch the message off, **Save**, or **Reset to default**. Changes apply to the next email sent. These are the same messages, stored in the same place (`message_templates`), as on the Templates page, so changing one in either place changes it in both. Staff can move orders between stages (and so trigger these emails) but can't edit the wording.

**Preorder emails (`/admin/content` → *Preorder emails*, admin only)** — the section for the emails about an order that includes a **preorder** item (a size that was sold out when it was ordered). The customer gets **Preorder placed** where an ordinary order gets *Order placed* — whether they ordered on the website or you recorded the order yourself under Finance → Sales with *Email the customer* ticked, so both get the very same email in the same words; after that the order sends the usual shipped / out for delivery / paid emails. Open the card to change its **subject** and **message** — with the same placeholders as the other order emails, including `{preorderNote}` (the "Preorder Now and Our Sales Agent Will Reach Out." line) — preview it, switch it off, **Save** or **Reset to default**. The section also holds **New preorder**, the note *you* get at the store's email address when a customer preorders on the website (its subject is fixed, and an order you record yourself is never announced to you). Same messages, same place (`message_templates`), as on the Templates page. A recorded order reads exactly like a website one: cash that hasn't been handed over yet says *Cash on delivery* in its emails and receipt, as the website's does.

**No pre-order ship date.** Pre-orders don't carry a date any more: the Preorder tag just adds a banner to the product page, and the product editor has no ship-date field. The old "ship date changed" email is gone too (it no longer appears under Templates; old copies still show in the Emails outbox, marked retired).

**Cancellation requests.** A customer can ask to cancel an order that hasn't shipped from its page in their account. They are emailed straight away to say the request was received, the brand is emailed once, and the admin order page shows a "Customer requested cancellation" banner with the reason. Nothing is cancelled automatically — an admin or staff member decides. **Cancel order** on the admin order page (for an order that is still Placed, before it ships) cancels it, puts its stock back and emails the customer the cancellation confirmation; a **Refund** on such an order that the customer had asked to cancel does the same, including the customer email. Both emails carry the PDF receipt, and both wordings are editable in Templates.

## Coupons: what each one costs, and the influencer's cut

**Admin → Discounts.** Every coupon shows what it has **cost so far** and, for admins, who it belongs to and what is **owed** to them. **Click a coupon's code** (or "Orders & cost") to open its own page:

- **Cost.** How many orders used it, the **discount given** (for a free-delivery coupon, the delivery waived), the total the customers paid, and — for admins — the **total cost of the coupon** (discount + the influencer's cut).
- **Every order that used it**, newest first, each linking to the order: date, customer, status, the discount on that order, the order total and (admins) the cut it earned. Filter by *Counted* (delivered, or paid in advance), *Waiting for delivery*, or *Not counted* (cancelled, refunded, returned, or a test order left out of the finance reports — the sale didn't happen, so neither the discount nor the cut is counted). The coupon code on an order page links back here.
- **Influencer & cut (admins only).** Type the influencer's name (and contact) and the cut they were promised: **a percentage** of what the customer paid for the items (after the coupon is taken off, delivery not included) or **a fixed amount per order**. Every new order that uses the code earns that cut, fixed at the rate in force when the order was placed. The first time you set a cut on a coupon that already has orders, it offers to **work it out for those orders too**. The page then shows **cut earned** (on counted orders), **waiting** (added once those orders are delivered), **paid so far** and **due now**.
- **Paying them.** Under *Record a payment* enter what you paid, the date and how, and **due now** drops by that amount — **Paid it all** brings it to ৳0 in one click. New orders then start adding to it again. Every payment is listed (with who recorded it) and can be removed if entered by mistake; paying more than is owed asks first and the extra shows as "paid ahead", used up by future cuts.

Staff (who can't open Finance) still see each coupon's orders and cost, but not influencer names, cuts, payments or amounts owed. A coupon with payments recorded can't be deleted (deactivate it instead). One additive migration (`20261204090000_coupon_cost_and_influencer_cut`). The influencer payments are **not** added to Finance → Expenses automatically.

## Free delivery tags

Each product's admin editor (Organize panel) has a **Free delivery** field — None / Inside Dhaka / Nationwide — that renders as a tag on that product's PDP next to Add to cart. Purely informational (it doesn't currently zero out the shipping line at checkout, which is calculated per-order from the shipping zone).

## Per-product size guide

Each product's admin editor has a **Size guide** panel (`Product.sizeGuide`, a JSON column — `src/lib/size-guide.ts`): a table of measurement columns you name yourself (defaults to Chest/Length/Sleeve, add up to 12, remove any) and rows keyed by size — add as many size rows as you need, no cap. "Use sizes from variants" prefills the row list from that product's own variant sizes so they can't drift apart. A product's PDP "Size guide →" link carries its slug (`/size-guide?product=<slug>`) and is **only shown when the product has a size guide**. There is **no default chart**: a product whose admins entered no rows simply has no size guide — no link on its page, and nothing is substituted. The size guide page looks that product up and shows its guide — its **pictures** (if any) centred, one under the other, then its table; opened with no product, or for a product without a guide, it says so in a line of text instead. The static link to the bare `/size-guide` page was removed from the footer, and it is no longer listed in the sitemap.

**Pictures in a size guide.** Under the table, both the product's Size guide panel and the template editor have a **Pictures** area: **+ Upload pictures** (or drop files on it) — JPG, PNG, WEBP, GIF or AVIF, up to 6 per guide, reorderable with the arrows and removable with ✕. A guide can be pictures only (no table rows needed) or both. On the customer's Size guide page the pictures are centred in the middle of the page, each at its own proportions — never cropped or stretched; a small picture keeps its own size and a large one shrinks to fit (full width on a phone) — and tapping one opens it full size in a new tab for pinch-zooming. Pictures are hosted the same way product photos are (ImgBB), and each is saved with its own width and height so the page doesn't jump while it loads.

**Reusable size guide templates** — `/admin/size-guides` lets you build a named size guide (a measurements table, pictures, or both) once (e.g. "Men's Tees", "Snapbacks — One Size") and save it (`SizeGuideTemplate` model). From any product's own Size guide panel, pick a saved template from the dropdown and hit **Import** to copy its columns, rows and pictures straight into that product — no retyping the same table for every product that shares a fit. Importing replaces whatever's currently in the product's table and pictures; it doesn't link back to the template afterward, so editing the product's copy (or the template later) never affects the other.

## Category branches (Men / Women / Unisex)

Categories are fully admin-managed from `/admin/categories` — no more hard-coded list. Every category belongs to one main branch: pick Men, Women, or Unisex (mandatory) before naming a subcategory ("Jeans", "Hoodies", whatever the store sells). Trying to add a name that already exists under that branch shows an inline error instead of creating a duplicate. A category created under **Unisex** is automatically mirrored into Men and Women under the same name, so it's browsable from either gender's header dropdown and selectable on a Men's or Women's product too — the products themselves never duplicate or move.

**Unisex products and the Men / Women sub categories.** A Unisex product is listed under both Men and Women. In the product editor's **Organize** panel, choosing **Unisex** as the main category shows a nested pair of selects under the Unisex sub category: **Also list under Men → sub category** and **Also list under Women → sub category** (each defaults to *none*). Pick, say, Men → Tees and Women → Tops and the product also appears on `/men/tees`, `/women/tops`, in the homepage "Shop by category" drill-down under those categories, and in the admin product list (shown as "also: Men → Tees · Women → Tops", and found by that category's filter) — on top of where its Unisex sub category already puts it (the same-name Men and Women categories). Leave them on *none* and nothing changes from before. They're only for Unisex products: a Men's or Women's product just sits in its own category, and moving a product to Men or Women clears them. A category that a Unisex product is listed under can't be deleted until the product is moved (its product count includes these). The JSON import takes the same thing as optional `"menCategory"` and `"womenCategory"` (names) on a UNISEX product. One additive migration (`20261128090000_unisex_men_women_categories`: two nullable columns on `Product`).

The storefront header's Men/Women dropdowns, `/men/[category]` and `/women/[category]` pages, and the admin product editor's category picker all read live from this same table, so a category added in the admin panel shows up everywhere immediately — no code change or redeploy. The product editor's **Organize** panel is a two-step picker: main branch first, then that branch's subcategories (mandatory, single-select) — there's no separate Gender field any more, since a product's gender is simply its chosen category's branch. The selected subcategory's name shows as a small tag on every product card. A product saved under a Unisex subcategory shows up when browsing either `/men` or `/women` (matched by branch + Unisex at query time), not just under Unisex.

The old flat `Category`-shared-by-both-genders model and the separate `Collection`/"drops" feature have both been removed — categories are now the only taxonomy, and they're the one driving navigation, filtering, and sorting across the whole site.

Each category also carries an optional **image** (`Category.imageUrl`, set from the same `/admin/categories` page — "Add image"/"Change image" next to its name). That's the tile photo everywhere a category shows up as a tile: the homepage's "Shop by category" spotlight and the `/men`/`/women` gender-hub category grid. No image set — the hand-drawn shape placeholder shows instead, same as before this existed.

## Hero images

Two editorial banners are admin-uploadable from `/admin/content`, no code deploy needed:

- **Homepage hero** — eyebrow/headline/sub copy, background color, and the **slideshow** next to the headline. Under *Hero slideshow* in the panel the owner chooses what it shows: **Newest products** (the default — the newest live products that have a photo, 3–20 of them, 12 by default, updating by itself as products are added), **Products I choose** (up to 20, in the order picked — ↑/↓/✕ in the list), or **Pictures I upload** (plain pictures, up to 8 per upload, not linked to anything). If the chosen source has nothing to show another stands in (newest → uploaded pictures; picked → newest → pictures; pictures → newest), so the hero is never empty while the shop has products with photos. Customers can **swipe** it (finger or mouse drag), use the arrows / dots / ← → keys, and **tap a product slide to open that product**; it moves on by itself every 2¼ s (`HERO_AUTOPLAY_MS`) and holds still while the pointer is over it, a finger is on it, it has keyboard focus, the tab is in the background, or the visitor asked their device for reduced motion. The small `01 ——— 12` counter under the *Shop now* button is the slideshow's own counter, with previous/next arrows.
- **Featured drop** — the homepage's "Featured drop" section (a big product panel with its Add-to-cart controls). `/admin/content` → *Featured drop* has an **ON/OFF button** that takes effect straight away (no Publish needed): off removes the whole section from the homepage and remembers the chosen product for when it is turned back on. With no product chosen ("Newest product (automatic)") the section shows the newest one.
- **Gender hub heroes** (Men hero image / Women hero image) — the banner at the top of `/men` and `/women`, behind the "Shop Men/Women" button. Each is just one photo (the page's own title/eyebrow text already sits above it) — stored as `ContentBlock` rows keyed `men_hero`/`women_hero`, same pattern as the homepage hero's `home_hero` block. Unset — the drawn "EDITORIAL HERO" placeholder shows instead.

## Auto-generated slug and SKU

Both fields are generated for the admin — though a new variant's SKU can be typed over (see below) — and both are kept — slug is the product's actual `/product/<slug>` URL (can't be dropped without breaking every product link), SKU is what the products list and Finance's variant picker key off of (dropping it would lose that, so it's generated instead). The **Slug** field under Status & SEO auto-fills from the title as it's typed, until the admin edits the slug directly — from then on (and always, when editing an already-saved product) it stops auto-syncing, so renaming a product later never silently changes a URL that might already be shared or indexed.

**SKU**: a saved variant's SKU is shown as plain text and never changes. For a brand-new (unsaved) variant row it's an input, pre-filled with a title/size/color-derived candidate — type over it to use your own (e.g. `SCRIB-CAM-M`); it's cleaned (upper-case, letters/digits/dashes, 40 characters) and de-duplicated on save, and clearing the box goes back to the generated one. The generated candidate (e.g. `CRIMSO-M-BLA-N1LD`) appears the instant the row exists, built from a per-row random-looking token that's assigned once and then stays fixed while the preview's human-readable parts keep tracking the title/size/color as they're edited. That token comes from `useId()` (React's SSR/hydration-stable id primitive) rather than `Math.random()`, since the form's first render happens once on the server and once again during client hydration — a value that differed between those two passes would trip a hydration mismatch.

Both slug and SKU are re-verified for uniqueness server-side on every save (`ensureUniqueSlug`/`ensureUniqueSkus` in `src/actions/admin-products.ts`), not just trusted from the client: each checks the candidate against the database inside the save transaction and, only if it's genuinely taken by some other product/variant, appends a short random suffix (retrying until a free one is found) — so two products titled the same thing, or two variants that happen to land on the same seed, both still get a unique, title-resembling slug/SKU instead of the save failing outright. A further transaction-level retry (`runWithUniqueRetry`) covers the narrow race where two saves land on the same instant and both pass their checks before either commits — the retry's checks then see the first save's already-committed row and simply pick a different value, invisibly to the admin.

## Fixed size scale

Sizes aren't free text either: they come from one standard scale, XS, S, M, L, XL, XXL, XXXL (`src/lib/sizes.ts`), always shown in that order. In a product's editor, under **Sizes this product comes in**, you click a size to switch it on or off — for every colour at once — so a product can come in only S–XL, or only M and L, or any mix (a new apparel product starts with S–XXXL; XS is off until you switch it on). Switching a size off removes its rows when you press **Save product** (asking first if it had been saved or has stock; the stock history records what went, and past orders keep their line items), and the shop simply stops showing it. A product always keeps at least one size. Non-apparel products (bags, beanies, snapbacks, sock sets) use a single **One Size** variant instead: it's one more choice at the end of the same row ("XS … XXXL or **One Size**"), and it is the product's only size, so choosing it — or going back to the regular sizes — replaces every size row (asking first if any was saved or has stock; the old rows' stock is written to the stock history and the new rows start at 0). The product page shows exactly the sizes the product comes in, in the standard order, and opens on the first size that is in stock; a size that's out of stock is shown as SOLD OUT / PREORDER as described above. In the JSON import, `"sizes": ["S", "M", "L", "XL"]` picks the sizes (or `"sizing": "ONE_SIZE"`; `"APPAREL"` / `"APPAREL_XS"` are shortcuts for S–XXXL / XS–XXXL).

A product saved before this scheme existed (or before XXXL did) can have a color missing a size — opening it in the editor fills the gap in as a fresh, zero-stock row automatically, and the product is permanently complete again the next time it's saved.

## Product descriptions — Mood, Build, How n when to wear

Every product page has three description sections instead of one block of text: **Mood** (the feel of the piece), **Build** (fabric, fit, construction, care) and **How n when to wear** (styling and occasions). On desktop the three sit side by side across the full width of the page, each in its own card; on mobile they stack one under another. Each heading is in its own brand colour (pink, cyan, lime) and wrapped in crayon marks from the brand sheet — `{ }`, `[ ]` and `## … !!`.

In the admin, the product editor has a **Description — three sections** panel with one box per section. Type plain text: leave a blank line between paragraphs, and start a line with `- ` to make a bullet (handy for Build). **All three sections are optional** — a listing can be saved, and published (Active), with any of them blank, and written up later. A section left empty is simply not shown on the storefront (and if all three are empty the description block is left off the page).

Products that existed before this change keep their old description as their **Mood**; Build and How n when to wear start empty, so those products show only the Mood card until you write the others — nothing forces you to. (`Product.description` is still kept in step with Mood.)

## Copying a photo's link

On a product's page in the admin, every uploaded photo has a **Copy link** button directly under it. Click it and that photo's own web address (the `https://i.ibb.co/…` link it is hosted at) is on your clipboard; the button says **Copied ✓** for a moment. A product with five photos has five buttons, each copying its own photo's link, and they stay with their photos when you reorder or delete. A placeholder frame (no photo uploaded) shows a greyed-out **No link**. Photos you've chosen on the *new product* page but haven't saved yet have no link until the product is saved.

## Photo thumbnails (the hover wheel's small pictures)

The little circles in a product's hover wheel (and the phone's press-and-hold peek) show a **tiny copy** of each photo — about 120×120 pixels, a few KB — instead of the full-size photo. Each one is made once, kept in the database (table `ProductImageThumb`, deliberately separate from `ProductImage` so the photo rows that ride along in every product list never carry image bytes) and served from `/api/product-images/<photo id>/thumb` with a one-year browser/CDN cache. A circle therefore fills in the moment the wheel opens, and the image host is never touched again for it.

**Why the circles used to stay blank for a long time — it was not the database.** Nothing is read from the database when you hover (the photo addresses already come with the product list). The slowness was the image host: photos live on ImgBB at whatever size they were uploaded (up to ~3.5MB each), and the site's general-purpose image resizer (`next/image`) has to download the *whole original* and shrink it before it can return even a 48-pixel circle — once for every size it is asked for. For a product with nine photos that can be tens of MB moving before the first circle fills. A pre-made thumbnail takes all of that away.

- **New photos** get their thumbnail automatically, at upload (made in parallel with sending the photo to ImgBB, from the file already in hand).
- **Photos uploaded before this existed** have none yet. The first time one is looked at its thumbnail is made on the spot (one slower look, then fast for everyone). Or make them all in one go: on **Products** in the admin, a bar at the top reads "*N photos have no small thumbnail yet*" with a **Prepare photo thumbnails** button. Press it once after this is deployed and keep the page open: it works through them in batches (newest products first), shows a running count, and finishes with "Made N" — plus how many couldn't be prepared (the image host didn't answer; press it again later). The bar disappears once every photo has a thumbnail.
- Thumbnails are only ever made from photos on the image host (ImgBB: `i.ibb.co` / `i.ibb.co.com`) or the oldest inline ones. Every web-addressed photo without a thumbnail counts toward the bar; any that can't be made are listed with the reason (for example "photo is on example.com, not the image host" or "image host answered 403"). In the wheel, a photo that can't be shown falls back to the old, slower way, and empty placeholder slots get no circle at all. On a phone, once the wheel has opened the finger may slide freely — it stays until the finger lifts, and the page doesn't scroll under it. `IMAGE_FETCH_HOSTS` (comma-separated `host[:port]`) adds hosts for local testing only — leave it unset in production.
- Deploying this adds `sharp` as a direct dependency (`npm install`) and one new database table (`prisma migrate deploy`, which the Vercel build already runs): additive, nothing existing changes.

## Importing products (JSON)

**Products → Import** (`/admin/products/import`) creates products from pasted JSON — the quick way to add several products, or one with many colours, without filling the form by hand. Anyone who can use Products can use it (staff included).

1. Paste the JSON (or **Load a .json file**) and press **Preview**. Nothing is saved: for each product you see its category, price, colour × size count, SKUs and tags, plus anything wrong, in plain words.
2. Press **Create N drafts**. Products are created one at a time, always as **Drafts**, through the same save code as the product form — so SKUs, stock history, tags and the shop's cached pages come out exactly as if they'd been typed in.
3. Open each draft, add its photos, set **Status** to Active and Save. (A draft has no public page, so review it in the admin.)

How it behaves:

- **Safe to repeat.** A product whose slug already exists is skipped, so importing the same file twice changes nothing.
- **Problems are per product.** An unknown category (the real ones are listed), a misspelt field name, a bad hex colour, a SKU already used by another product, duplicate slugs or SKUs inside the paste, a markdown that isn't below the price… each marks only that product "Needs fixing"; the rest still import.
- **Forgiving about pasting.** ```` ```json ```` fences and a stray byte-order mark are removed; curly quotes are called out by name.
- **Limits.** Up to 30 products and 1 MB per paste. Staff can't set `purchaseCost` (they're told it was ignored).
- **Not included (yet):** photos — add them in the editor. Collections aren't stored (the form has no such field).

The format, with a copyable example, is on the page itself (the "JSON format" panel); it lives in `src/lib/product-import-example.ts`. In short: `gender` + `category` by name, `price` (+ `salePrice` or `discount`), `mood`, `build` and `howToWear` (lists are fine), `colors` (`name`, `hex`, optional `code`/`stock`/`price`/`noPreorder`), `skuPattern` like `SCRIB-{COLOR}-{SIZE}`, and top-level `stock` / `noPreorder` for every variant (sold-out sizes are open to preorder unless `noPreorder` is `true`; an old `preorderAdvance` is still accepted and ignored). Every colour gets all six sizes, just the ones in a `"sizes"` list (e.g. `["S", "M", "L"]`), or One Size with `"sizing": "ONE_SIZE"`.

SKUs of a product made by hand can also be typed now: the SKU box of a new variant row is an input pre-filled with the generated value.

## Admin product editor reliability fixes

Three bugs made the product editor feel unreliable, on top of the slug/SKU work above:

- **Tags (and everything else) resetting when switching products.** The editor is a big client component whose fields are only ever initialized once, from its `initial` prop — but clicking from one product's edit page to another's is a same-route navigation (`/admin/products/[id]` → `/admin/products/[id]`), which React doesn't treat as a reason to re-mount the component, so none of those `useState` initializers re-ran for the new product. Every field — title, tags, variants, images, all of it — kept showing whichever product the form happened to mount with first. Fixed with `key={product.id}` (and `key="new"` on the create page) on `<ProductEditorForm>`, which tells React these are different logical instances and forces a real remount per product.
- **Saving an existing product could fail with "That ... is already in use" for no apparent reason.** Two existing variants trading sizes (or two colors trading names) is a perfectly valid end state with no duplicate anywhere — but Postgres checks `@@unique([productId, size, color])` immediately after each row is written, not deferred to commit, so writing one row's new value while another still held it collided mid-save even though the transaction would have balanced out. `saveProduct()` now parks every variant whose size or colour is changing on a temporary, guaranteed-unique placeholder first (one statement for all of them), then writes every real value once nothing is contested — closing the one gap the slug/SKU uniqueness checks above couldn't, since those only ever validate against the database's state *before* a save begins.
- **Photo uploads stalling on the second photo.** Product photos no longer go through the page's normal "server action" channel (which the browser runs strictly one after another and which re-renders the page after each call — a second photo could wait behind the first one for ever). Each photo now goes to its own upload endpoint, one at a time, and the box shows real progress ("Sending image 2 of 5 — 63%", then "Saving image 2 of 5…"). A photo over ~3.5MB is shrunk in your browser first (JPEG, longest side 3000px — far more than the store ever shows) because the host refuses requests over about 4.5MB. Talking to the image host (ImgBB) is stricter too: every attempt starts on a fresh connection, an attempt gives up after 15 seconds, and it tries 3 times, so a stuck request fails in well under a minute with a message like "ImgBB didn't answer within 15s (tried 3 times…)" instead of spinning. A failure on one photo is named while the rest carry on, and on the new-product page you always land on the saved product, even if some photos failed. If a photo still fails, the message says why and the host's function logs have one `[imgbb] attempt …` line per try.

**Deleting a product** now opens a proper confirmation popup (the product's name, how many photos and size/colour rows go with it, "past orders keep their line items"). The Cancel button is focused by default, so a stray Enter can't delete anything; Escape or a click outside also cancels.

## Chat bubble

A floating chat button styled to match the site (lime square with a pink offset shadow and a hand-drawn bubble; its panel closes on Escape or an outside tap), bottom-right on every storefront page, offers direct WhatsApp and/or Messenger links to the store's contact accounts. Off by default — turn it on and fill in a WhatsApp number and/or a Facebook Messenger page username/ID at `/admin/settings` → Chat. Only the option(s) with a value filled in are shown, so either channel works alone. The WhatsApp link opens `wa.me` with your configured number and an optional prefilled message; the Messenger link opens `m.me/<page>` — both in a new tab, no page credentials or SDKs involved.

## Admin and staff roles

**Admin** can use everything. **Staff** can use only Orders, Products, **Inventory**, Customers, Discounts, Size guides and Categories (plus their own two-factor setup under Settings → "My security"; on a product page they don't see or change its **Purchase cost**, or any buying cost on the Inventory page — admin-only finance figures); the Dashboard, Finance, Analytics, Content CMS, Footer, Emails, Templates, store settings and team accounts are admin-only. This is enforced on the server — every admin action and page checks the account's role, read fresh from the database, so demoting or removing an account takes effect immediately. A staff login lands on Orders. Admins manage accounts at `/admin/settings` → Roles. The rules live in `src/lib/admin-areas.ts`.

**Changing your own password:** every admin and staff member can do it at `/admin/settings` → Security (staff: "My security") → **Change password**. It asks for the current password (a wrong one counts toward the same 5-attempt lockout as logging in), and on success signs the account out on every *other* device while keeping the current one signed in. Nobody can change another person's password from there; an admin who needs to reset someone else removes and re-invites that account under Roles.

## Two-factor authentication (admin/staff)

`/admin/settings` → **Security** lets any admin or staff account turn on TOTP-based 2FA (compatible with Google Authenticator, Authy, 1Password, etc.) for their own login — scan the QR code (generated locally via the `qrcode` package; the secret is never sent to any third party) or enter the manual key, confirm with a 6-digit code, and save the one-time backup codes shown afterward. Everything is tied to the account that is signed in: its secret, backup codes and spent-code marker live on that account's own row, no action takes an account id, and the secret is never sent to the browser again after setup.

Once enabled, **every** way of signing in needs the second step — email/password and Google alike: a live 6-digit code or an unused backup code. How it is protected:
- **Codes are single-use.** A code is only accepted for a 30-second step later than the last one used, so a code that was already used (or seen over a shoulder) can't be replayed; a backup code is removed the moment it works.
- **Guessing is capped.** Wrong codes count against the same 5-attempt / 15-minute lockout as passwords, and a correct password does *not* reset that counter — it only resets when the code step succeeds — so knowing the password doesn't give unlimited tries at the code.
- **Turning it off takes the password *and* a current code** (or a backup code), so neither a stolen session nor a stolen password alone can strip it. Turning it on or off signs out every other device.
- A forged or tampered "half-logged-in" cookie is rejected (it is signed, and names exactly one account).

The TOTP implementation (`src/lib/totp.ts`) is a from-scratch RFC 6238 implementation with no third-party dependency for the cryptographic core, checked against the RFC's own test vectors.

## Finance

`/admin/finance` (admin only) is the shop's books. Four tabs — **Overview · Sales · Expenses · Statement** — each with a date-range picker (This month, Last month, Last 30/90 days, This year, All time, or any from–to dates, in Bangladesh time). The whole section speaks four numbers:

- **Total Sales** — revenue: what customers paid for the orders that count (products after discounts, plus delivery charged).
- **Buying Cost** — what the products that were sold cost to buy: each product's **Purchase cost** (Products → edit) × the units sold. Stock you buy is *not* an expense when you pay for it; it becomes a cost when it sells.
- **Expenses** — every other cost: freight and customs on a shipment, ads, rent, packaging, courier… entered under Expenses.
- **Profit** = Total Sales − Buying Cost − Expenses.

An order counts as a sale once it is **Paid** (delivered, with the money in — stored as Delivered), or has been **paid in full up front**, and has not been cancelled, refunded or returned. An advance on its own is not a sale: the order counts when the rest is paid too (set it to **Paid**). There is no separate "cash collected" step: **Paid** is that step. Moving an order back from Paid un-counts it until it is Paid again.

- **Overview** — the four figures, a profit & loss for the period, a bar showing where Total Sales went (buying cost / expenses / profit), expenses paid by each owner, a month-by-month table, and shortcuts to record an expense or a sale. A yellow notice appears if some sold units have no Purchase cost (Profit is then overstated).
- **Sales** — *every* sale as a row: date, order number, customer, products (with SKU), status, payment, total, buying cost and profit. Orders from the website appear on their own; **click any row to open that order under Orders with its full details.** Filter by source (website / recorded), by the order stages — **Placed · Shipped · Out for delivery · Paid · Cancelled · Refunded · Returned** — or search by customer, order number, phone, product name, **SKU**, size or colour. **Record a sale made outside the website** (Instagram, in person…): the product box finds a product by *any* detail — name, SKU, size, colour, category, price, even "low stock" — and the sale takes its stock off the shelf. A size that is **sold out but open to preorder** can be added too — the box marks it **preorder** in yellow, and the sale records it as a preorder line that takes no stock (it shows *preorder* on the order, the receipt and the lists, like a website preorder); a sold-out size with **No preorder** ticked can't be sold, and the form says so. A recorded sale **is an order, handled like one placed on the website** (number `MS-…`, tagged *Recorded*): the form starts it at **Order placed** — *not paid*: the money is due on delivery, and it only counts in Total Sales once it is **Paid** (or paid in full up front) — or at **Shipped**, **Out for delivery** or **Paid** if it is already further along (with the courier and tracking reference for the shipped stages). Fill **Advance paid** to record an advance, with how it was paid and a reference: the form shows what is left to pay, **Paid in full** fills the whole total, and an advance that covers everything makes the sale paid in full up front. The delivery charge starts from what the website would charge — pick **Inside Dhaka**, **Outside Dhaka** or **No delivery** (the store's rates, or the product's own delivery charge; the highest one when several products are on the sale) — and can be changed. Type the customer's **email** and the form emails them the order's confirmation with the receipt (*Preorder placed* when the sale includes a preorder item) (the box is ticked once there is an address; untick it to stay quiet). The order then appears in Orders and moves through the same stages from its page — where the advance is changed too — and its history says who recorded it and the advance. It can be edited (what is left to pay is worked out again, and an advance can't be more than the new total) or deleted from its order page, and is emailed like any other order when you move it between stages or record an advance — **if you typed an email address on it** (leave it empty for a sale with nobody to email, and the order page says so). The team isn't sent its own notes about a recorded sale, and cancelling or refunding one sends the customer nothing. Tick rows to delete recorded sales, or to take orders out of the finance reports (e.g. test orders) and restore them later.
- **Expenses** — top-right is **New expense category**: categories only exist once you create them there (there are no built-in ones), and then they appear in the category drop-downs. Rename any time; a category that has expenses can't be deleted (you're told why). Each recorded expense is **one row showing everything** — date, category, what it was for, notes, paid to, payment method, which owner paid, amount, who recorded it — nothing hides behind a click. Payment methods: Cash, bKash, Bank, Card, Other. **Owners** (collapsed panel) are the people who pay for things; filter the list by owner or category, or search.
- **Statement** — a formal **Statement of Income & Expenses** for any period, laid out as accountants expect: letterhead with the store's details, statement number, period, date issued and currency; key figures; a **statement of profit or loss** with note references and % of sales (deductions in brackets, totals ruled off, profit double-underlined); **Schedule A — Sales** and **Schedule B — Expenses** listing every entry behind the figures; **Notes** that state the basis (what counts as a sale, how Buying Cost is worked out, what isn't counted yet, orders left out); and *Prepared by* / *Reviewed and approved by* signature lines. Choose the contents (full / summary only / summary + one schedule), then **Open printable statement / PDF** (A4, the store name, statement number and "Page x of y" in every page's footer — use the browser's Print → Save as PDF) or **Download CSV**. The preview, the print view and the CSV are all drawn from one model, so they can never disagree.

If anything can't be done, the screen says **why**, next to what you clicked — see *When something goes wrong* below.

## Inventory

`/admin/inventory` (admin **and** staff — staff don't see buying costs) is for looking stock up and updating it quickly, and sits outside Finance.

- **The top strip** shows the total inventory: units in stock, **Inventory at buying cost** (admin only), **Worth when sold** at today's selling prices (discounts included), the profit that would make (admin only), and how many sizes are low or sold out.
- **Every product is a row**: photo, name, category, the sizes in stock with a count each (amber = low, red = none), total units, what that stock cost to buy, and what it will fetch when sold. Search by name, SKU, size, colour, category or tag; filter to low stock / sizes sold out / nothing left; sort by name, what needs restocking first, units or worth.
- **Click a row** and a semi-transparent menu opens over the list with **every size and colour**: the count, a *LOW STOCK / SOLD OUT* marker, its worth, and a box to **add stock** — type a number and press Enter, or tap +1 / +5 / +10 then Add. *More* lets you **remove** units (a reason is required — damaged, lost, miscounted) or do a **stock-take** (set the exact count on the shelf). Below is the product's **recent stock history**: when, which size, the change, the new count, why (sale, restock, correction…), and who.

### Stock stays in sync everywhere

Stock is changed from several places — website checkout, order cancellations/refunds/failed payments, recorded sales, the Inventory screen, the product editor — so there is exactly **one code path that changes it** (`src/lib/stock.ts`), and it is built so two things happening at once can never corrupt a count:

- Every change is a **delta applied in one atomic database statement** (`stock = stock + n`, refused if it would go below zero) — never "read the number, then write a number" — so a sale landing at the same moment as a restock, or two people editing, can't overwrite each other or oversell.
- A **stock-take** is only accepted if the count is still what you saw when you opened it; if someone else changed it meanwhile you are told the current number and nothing is overwritten.
- **Every change leaves a history row** (`StockMovement`) in the same transaction, so each size's history always adds up to its count — and the database itself refuses a negative count. If the two ever disagree (they should not), the Inventory page shows a banner and an admin can repair the history.
- After a change, the storefront's sold-out/preorder badges and the admin screens refresh, and "back in stock" emails are sent when a size goes from none to some — whichever screen caused it.

### When something goes wrong

Every action in Finance, Inventory and Orders answers with a reason in plain words next to what you clicked — "Not enough stock: only 3 left of …", "That category already exists", "This order has already been delivered; refresh to see its current state". A dropped connection or a site update in the middle of a click shows "Couldn't reach the server, so nothing was saved…" instead of an error page, and nothing is lost on the screen.

## Motion & lighting

The storefront carries a small ambient/interactive motion layer, all opt-out via `prefers-reduced-motion` (CSS-driven effects are neutralized automatically by the global reduced-motion rule in `globals.css`; JS-driven ones check `window.matchMedia` themselves):

- **Background wall** — a fixed scatter of the site's own circle/square/X marks (`.site-wall` in `globals.css`, same fixed-div pattern as the film grain, mounted once in the storefront layout, negative `z-index` so it always stays behind content). Tuned to read clearly as a deliberate wallpaper without competing with foreground content.
- **Crayon scribble accents** — `CrayonScribble.tsx`, a fan of textured crayon strokes (SVG `feTurbulence`/`feDisplacementMap` for the hand-drawn roughness) scattered across open space on the homepage hero, the three homepage section headers, the gender-hub PLP header, and the footer — each a distinct brand color, each `id` unique per page for its SVG filter.
- **Product photo wheel** — point at a product card on a desktop (homepage, men's/women's pages, any category) and, along with the crayon circle, a half-circle "wheel" of small round thumbnails of *all* that product's photos fans out beside it — to the right if the card is on the left of the page, to the left if it is on the right, over the neighbouring card or the free space. It is drawn on and undrawn at the same speed as the crayon circle, disappears when the pointer moves away, and is skipped for products with fewer than two photos. **On a phone or tablet it is a peek:** press and hold a card for about a fifth of a second and the wheel opens beside it; keep holding and it stays — even if your finger slides or you scroll the page, when the wheel rides along with its card — and lift your finger and it closes (as the crayon circle undraws) — and that press does *not* open the product (a quick tap still does, and if your finger starts to scroll on a card the wheel opens straight away, together with the crayon circle). Holding a finger on a card that has a wheel also no longer pops up the phone's own link menu or selects text. The circles show tiny pre-made thumbnails, so they fill in at once (see "Photo thumbnails" below). (`ProductWheel.tsx`)
- **Film grain** — a fixed, near-invisible animated grain overlay (`.site-grain` in `globals.css`, mounted once in the storefront layout).
- **Marquee ticker** — an endless-scroll brand strip (`MarqueeTicker.tsx`) between the header and page content. Its headlines are admin-editable from `/admin/content`'s "Marquee ticker" panel (3–5 lines, any length) instead of hard-coded.
- **Magnetic buttons** — `Button.tsx` pulls slightly toward the cursor on hover (pointer-move only, skipped on touch) with a lime glow; falls back to the existing CSS hover styles with the pointer away or reduced motion on.
- **Button hover scribble** — every non-text `Button` draws in a hand-scribbled underline, sized to match the button's own full width exactly (not just centered text), below it on hover/focus. Color is chosen by a deterministic hash of the button's own label (stable, not random-each-render) from the brand palette minus that variant's own dominant color, so it always reads as a distinct accent rather than blending in. Pure CSS `:hover`/`:focus-visible` stroke-dashoffset draw-on, same technique as the nav's scribble-link underline.
- **Scroll reveal + 3D tilt** — `ProductCard.tsx` fades/slides in as it enters the viewport (`IntersectionObserver`, defaults visible so it never breaks with JS off) and tilts toward the cursor on hover.
- **Glitch / RGB-split hover** — `.glitch-text` (`globals.css`) applied via `className` + `data-text` on the homepage hero badge and the sale tag pill; pure CSS, no client JS. It doesn't set its own `position` — each usage site supplies one (already-`absolute`, or add `relative`), since forcing it in the shared rule would fight an already-positioned caller.
- **Scribble draw-on underline** — `ScribbleLink.tsx`, used for the header nav and footer legal links; pure CSS `:hover`/`:focus-visible`, no client JS.
- **Text scramble reveal** — `ScrambleHeadline.tsx` decodes the homepage hero headline in on mount; renders the real text immediately (SSR-safe) and only scrambles as a flourish on top.
- **Ink-splat click burst** — `AddToCartForm.tsx` spawns a brief colored splat at the click point on Add to cart / Preorder.
- **Preorder banner pulse** — the preorder-eligible banner in `AddToCartForm.tsx` pulses once when it appears, keyed to the selected variant so it only replays on a genuinely new preorder-eligible selection.
- **PDP image zoom** — on desktop, clicking the main product image toggles a 2.2x zoom anchored to the click point; moving the mouse while zoomed pans the view by re-anchoring the zoom's origin to the cursor, click again to zoom back out. Mouse-only (`pointerType === "mouse"`), so it never competes with the same element's touch-swipe slide navigation on mobile.
- **Loading: a game of Criss-Cross in crayon** — whenever the shop is waiting, two crayons (pink X, lime O) play a game of tic-tac-toe on a hand-drawn grid, turn by turn, and the caption turns into who won. There are four prerecorded games with different openings, winners (pink, lime, a draw) and lengths; each loading scene plays a random one, never the same twice in a row, and another starts if the wait outlasts the game. It shows on every page switch (`loading.tsx` for the shop and the admin), instantly on a click that would otherwise look frozen (slow server, or only a filter/sort/page changing — `NavigationPending`), and wherever content loads in place: "Load more", the size guide, buttons waiting on the server (a tiny board), the coupon check and the "Warming up…" page. It fades in only after ~0.1 s so quick page switches never flash it, and with reduced motion it is one still board. See ARCHITECTURE §8.13; the games are `src/lib/crayon-games.ts`.

The `Button` scribble treatment covers the shared `Button.tsx` component, which is what every real storefront CTA (Shop now, Add to cart, Preorder, Notify me, Checkout, etc.) is built from. Smaller account/admin-area raw `<button>` elements (form saves, qty steppers, accordion toggles) intentionally don't carry it — the effect is sized and paced for a primary call-to-action, not a utility control.

## Security

A full security audit in November 2026 found and fixed, among others, a two-factor bypass, public payment URLs that let anyone cancel any order, a way to settle an expensive order with a cheap payment, and a vulnerable Next.js version — the full list, worst first, is in `ARCHITECTURE.md` §18.1. What it means in practice:

- **Everyone was signed out once** when this shipped: session cookies are now bound to the one cookie they were issued for.
- **Rate limits** (`src/lib/rate-limit.ts`, counted in the `RateLimit` table) sit in front of logins, sign-up, the contact form, newsletter and back-in-stock sign-ups, coupon checks, placing an order and the order-lookup pages — loose enough for shoppers who share a mobile carrier's IP, tight enough to stop scripts. Over the limit, people see "Too many attempts from your network. Please wait a few minutes and try again."
- **Signing up with a password no longer claims guest orders** placed under that email — nothing proves the address is theirs. Signing up with Google (a verified address) still does, and anyone can track a guest order with its number + email at `/track`.
- **Google sign-in never takes over a password account**: a customer who registered with a password keeps logging in with it.
- **Draft products are private**: their page is a 404 and they can't be ordered until published.
- **The contact form's auto-reply** goes to an address at most 3 times a day, and repeats the sender's name without links, digits or symbols — so the form can't be used to send spam with the brand's name on it. The brand's own copy is untouched.
- **Payment callbacks** only act on what bKash/SSLCommerz confirm server-to-server (`ARCHITECTURE.md` §9.7). Both gateways are still switched off (COD only); before switching one on, run a sandbox payment end to end.

**Still to do by the store owner:**
1. **Rotate the ImgBB API key** at imgbb.com, then update `IMGBB_API_KEY` in Vercel — the old key was committed to this public repo and remains in its git history.
2. Make sure `SESSION_SECRET` is a long random value (`openssl rand -base64 48`; the app warns if it's under 32 characters) and `SITE_URL` is set in Vercel.
3. If the production database was ever seeded, delete or re-password `staff@invertedcrayon.com` and `rex@example.com` (their passwords are in this README).

## Notes for further work

- The free-delivery tag is presentational only; making it actually waive the shipping fee would mean threading it into `src/actions/checkout.ts`'s shipping-cost calculation.
- Google sign-in never attaches to an existing password account, and a Google email that differs from an existing account's email makes a second, separate account — there's no "link Google to my account" option for a signed-in customer yet.
- Password sign-ups have no email verification; adding one would let them claim guest orders again safely.

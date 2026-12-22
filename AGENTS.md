<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# AGENTS.md — Daybook

Instructions for AI coding agents (and humans) working in this repository. Read this file fully before making changes.

> **Visual design lives in [`DESIGN.md`](./DESIGN.md).** It is the source of truth for colours, typography, spacing, components and tone. Do not invent visual styles that contradict it. If `DESIGN.md` is missing or silent on something, keep it minimal and ask rather than guess.

---

## 1. What this project is

**Daybook** is the website and booking system for nail salons in Delhi NCR. Each client salon gets **its own copy running from this one codebase**: own web address (`<salon>.cembers.in`), database, photos, logins and Razorpay account (see §15). Within one copy there is exactly one salon, which may have **several studios** (§7 "Locations").

It has three surfaces:

| Surface | Who | Purpose |
|---|---|---|
| **Public site** (`/`) | Customers | Portfolio-led landing page: services and prices, gallery, Instagram reels, testimonials, team, location. Must look great and load fast on **phones first**, then laptops. |
| **Booking flow** (`/book`) | Customers (no login) | Pick a studio (only if the salon has several) → services → pick technician (optional, "Any available" by default) → date and slot → details → pay the booking amount through Razorpay → confirmation. |
| **Admin** (`/admin`) | Owner, receptionist | Day calendar per technician, bookings, walk-ins, staff/skills/shifts/leave, services and prices, booking-amount settings, portfolio, Instagram links, testimonials, closures. |
| **Staff portal** (`/staff`, phase 2) | Technicians | Their own schedule, mark completed/no-show, request leave. |

Scale: one salon, **10–12 technicians**, a few hundred bookings a month. Customers never log in.

---

## 2. Tech stack (decided — do not swap without asking)

| Concern | Choice |
|---|---|
| Framework | **Next.js (App Router), TypeScript `strict`** |
| UI | React + **Tailwind CSS v4** + **`motion`** (`motion/react`), per `DESIGN.md`. Radix primitives for menus/popovers/dialogs, `lucide-react` icons. |
| Components | **Our own library in `components/ui/`** (shadcn-style: we own the source, variants via `cva`, `cn()` = `clsx` + `tailwind-merge`). **Do not install shadcn/ui** or other component kits. Use Radix primitives only for behaviour-heavy parts (dialog, sheet, menu, popover, select, tooltip). Animations use `motion`, never `tw-animate-css`. |
| Fonts | **Geist** (sans) + **JetBrains Mono** (codes/IDs only), loaded with `next/font` — not `<link>` tags |
| Database | **PostgreSQL** (self-hosted on a Hostinger KVM VPS, India). Own database + own DB user for this app. |
| DB access | **`postgres` (postgres.js)**, raw SQL via tagged templates. **No ORM** (no Prisma, Drizzle, TypeORM). |
| Migrations | **dbmate**, plain `.sql` files in `db/migrations/` |
| Auth | **Better Auth** (database sessions in our Postgres, httpOnly cookies). **No hand-rolled JWT/refresh tokens.** |
| Payments | **Razorpay** (Orders API + Checkout + Webhooks) |
| Validation | **zod** at every trust boundary (request bodies, form input, env vars) |
| Tests | **Vitest** for domain logic; Playwright for the booking flow later |
| Hosting | VPS: one Next.js process per salon under **PM2** behind **Nginx** (the server's existing web server). Client salons' databases are on the VPS's Postgres, one each; the sales demo runs at `daybook.cembers.in` with Supabase (Mumbai). See `DEPLOY.md`. *(Decided by the owner, 2026-11-16 and 2026-12-15.)* |
| Package manager | **npm** |

Do not add dependencies casually. Prefer the platform and a few lines of code over a new package. Any new runtime dependency needs a one-line justification in the PR description.

---

## 3. Commands

> Fill these in as they are created. Keep this list accurate.

```bash
npm run dev            # start Next.js dev server
npm run build          # production build
npm run start          # run production build
npm run lint           # eslint
npm run typecheck      # next typegen && tsc --noEmit (route types like LayoutProps are generated)
npm test               # vitest
bash ~/daybook/deploy/deploy.sh <salon> [rollback]   # on the VPS only: build a release beside the live one, switch if it passes (DEPLOY.md)
npm run salon:new -- glambykaizen --name "Glam by Kaizen"   # a new salon's folder in salons/ (DEPLOY.md, "Adding a salon")
SALON=glambykaizen npm run dev   # the app as that salon (default: demo); same for build
npm run db:migrate     # dbmate up (DATABASE_URL)
npm run db:new -- name # dbmate new <name>
npm run db:seed        # load db/seed.sql (wipes catalog/bookings, keeps logins; staff logins need re-linking; a non-local DB needs `-- --yes`)
npm run db:demo        # realistic demo bookings: ~6 months back (for Reports, with bills) + 2 weeks ahead (dev only; re-runnable, customers 99999xxxxx; sets a sample GSTIN if none)
npm run brand:icons -- <salon>   # logo files from salons/<salon>/logo.png: header wordmark, admin mark, browser-tab + home-screen icon
npm run db:test:prepare        # apply migrations to the test database
npm run admin:create-user -- --role owner --name "Name" --email you@example.com   # prompts for a hidden password
npm run auth:schema            # print the SQL Better Auth expects (use it to write migrations after upgrades)
```

Before you call a task done, run **typecheck, lint and tests**, and report the result honestly.

---

## 4. Directory layout

```
app/
  (site)/              public pages: page.tsx, services/, team/, portfolio/
  book/                booking flow (client components inside)
  admin/               owner/receptionist area (auth-guarded)
  staff/               technician portal (phase 2)
  api/
    bookings/          availability + create hold
    payments/order/    create Razorpay order for a held booking
    payments/verify/   verify checkout signature (UX only, not final)
    webhooks/razorpay/ source of truth for payment state
    auth/[...all]/     Better Auth handler
    health/            for an uptime checker: 200 when the app and database answer, else 503
components/ui/         design-system components (see /kit in dev for every component)
components/site/       landing-page sections
components/booking/    customer booking flow
components/admin/      admin shell, calendar, booking panel, forms
components/attendance/ clock in/out, who's in today, the month (admin and staff portal)
components/seats/      the chair drawing and clock shared by the admin Seats board and the website's live seats
components/            other shared UI (no data fetching, no secrets)
server/                domain logic, server-only (availability, pricing, bookings, payments)
lib/                   small utilities: db.ts, env.ts, time.ts (IST), money.ts, razorpay.ts, auth.ts
db/
  migrations/          dbmate SQL migrations (append-only)
  seed.sql             dev seed data
  starter.sql          a new salon's first rows (opening hours only)
salons/<salon>/        one folder per salon: site.ts (identity, contact details, feature switches) and logo files
deploy/                server scripts: new-salon, deploy, backup, cron, create-login, restart
tests/                 vitest tests mirroring server/
public/                static assets
```

Every file in `server/` and `lib/db.ts`, `lib/razorpay.ts`, `lib/auth.ts` must start with `import 'server-only';`.

---

## 5. Next.js rules (keep to this subset)

- **Server components by default.** Public pages fetch from Postgres directly in server components so HTML is fully rendered (SEO + WhatsApp/Instagram link previews).
- **`'use client'` only for interactivity**: booking flow, gallery lightbox, menus, admin forms. Never import `server/`, `lib/db.ts` or secrets into a client component.
- **API = route handlers** (`app/api/**/route.ts`). Client code calls them with `fetch`. Do **not** use Server Actions for now.
- **Every page sets `metadata`** (title, description, Open Graph image). Public pages need good link previews.
- **Next.js 16 with Cache Components is on** (`cacheComponents: true`). Read `node_modules/next/dist/docs/01-app/01-getting-started/08-caching.md` before writing data-fetching code. Our rules:
  - **Public content that changes only when the owner edits it** (services, staff, portfolio, Instagram posts, testimonials, settings): read through `'use cache'` functions in `server/` with `cacheLife(...)` + `cacheTag(...)`, and invalidate the tag from the admin route handler after a write.
  - **Anything that must be fresh** (availability, bookings, admin and staff data, anything per-user or per-session): never cached; render it inside `<Suspense>` with a skeleton fallback.
  - No parallel/intercepting routes or experimental flags unless asked.
- **`middleware.ts` is now `proxy.ts`** in Next 16. Use it only for optimistic redirects (e.g. no session cookie → `/admin/login`), never as the auth check.
- Use `next/image` for all raster images, with explicit `sizes`. Next 16 deprecates `priority`: for the LCP/hero image use `loading="eager" fetchPriority="high"`.
- Server components must not import values (arrays, constants) from a `'use client'` module; they arrive as client references. Put shared constants in a plain module.
- **Hydration**: never render `Date.now()`, `new Date()` or random values in server-rendered markup that the client will re-render. Time-dependent UI (today's slots) is computed on the client or passed from the server as data.
- Environment variables: only `NEXT_PUBLIC_*` reaches the browser. **Secrets (`RAZORPAY_KEY_SECRET`, `DATABASE_URL`, `BETTER_AUTH_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) must never have that prefix.** Parse all env vars once with zod in `lib/env.ts`.

---

## 6. Database rules

- **Raw SQL with postgres.js tagged templates.** Values go in `${}` so they are sent as parameters. **Never build SQL by string concatenation.** Use `sql(identifier)` / `sql.unsafe` only with hard-coded identifiers, never user input.
- **Single shared pool** in `lib/db.ts`, cached on `globalThis` in development to survive hot reloads.
- Migrations are the schema's source of truth (no `schema.sql` dump). Supabase runs Postgres < 18, so `db/supabase-setup.sql` adds `uuidv7()` before the first migration.
- **Migrations are append-only.** Never edit a migration that has been applied anywhere; add a new one. Every migration has a `-- migrate:down` section.
- **Never change the live schema by hand.**
- Write row types by hand in `server/types.ts` (or next to the query). Keep them in sync with migrations.
- Multi-step writes (create booking + items, payment state changes) run in `sql.begin(...)` transactions.
- Naming: `snake_case` tables and columns, plural table names, `id uuid primary key default gen_random_uuid()`, `created_at` / `updated_at timestamptz not null default now()`.

### Core tables (summary — migrations are authoritative)

```
settings          booking_amount_type (fixed|percent), booking_amount_value, cancel_window_hours,
                  slot_interval_min, booking_window_days, lead_time_min, hold_minutes, studio_travel_min,
                  attendance_radius_m, attendance_late_min, attendance_recorded_to?
locations         id, name, slug, address?, phone?, whatsapp?, maps_url?, gstin?, billing_address?,
                  invoice_prefix?, cash_float_paise?, active, sort_order  (blank = the salon's own),
                  online_paused, online_paused_until?, latitude?, longitude? (attendance pin)
service_location_prices  service_id, location_id, price_paise  (no row = the menu price)
services          id, name, category, description, price_paise, duration_min,
                  booking_amount_override_paise?, active, sort_order
staff             id, name, photo_path, bio, specialties, active (takes bookings; off = has left), show_on_website, sort_order
staff_online_off  staff_id, location_id  (row = customers can't pick them online at that studio)
staff_services    staff_id, service_id, price_override_paise? (NULL in phase 1; for seniority pricing later)
staff_shifts      staff_id, location_id, weekday (0=Sun), start_time, end_time
staff_day_hours   staff_id, date  (that date ignores the weekly shifts and uses staff_day_shifts; none = not working)
staff_day_shifts  staff_id, date, location_id, starts_at, ends_at
staff_leave       staff_id, start_at, end_at, reason, status (requested|approved|rejected)
attendance        staff_id? | user_id? (exactly one), date, location_id, in_at, out_at?, in/out: via, by, place?, distance_m?
attendance_rota   staff_id, date, starts_at, ends_at  (what was planned, saved once the day is over)
seat_groups       location_id, name (unique per studio), sort_order
seats             group_id, name, status (free|occupied|break|out), free_at?, status_at, status_by?, show_on_website, sort_order
                  (locations.seats_public = shown on the website; seat_statuses is unused, drop it in a later release)
salon_closures    date, location_id? (NULL = every studio), reason
customers         id, name, phone (unique, normalised 10-digit Indian), email?
bookings          id, code (short human ref), customer_id, staff_id, location_id, start_at, end_at,
                  status, source (online|walk_in|phone), total_paise, amount_due_now_paise,
                  hold_expires_at?, notes, cancelled_at?, cancel_reason?
booking_items     booking_id, service_id, name_snapshot, price_snapshot_paise, duration_snapshot_min
payments          id, booking_id, rzp_order_id (unique), rzp_payment_id (unique, nullable),
                  amount_paise, status, refund_id?, raw jsonb
portfolio_items   id, image_path, category, caption, featured, sort_order
instagram_posts   id, url, kind (reel|post), thumbnail_path?, placement (hero|portfolio|reviews), sort_order
testimonials      id, name, quote, rating, media_url?, visible, sort_order
users / sessions  managed by Better Auth; app role on user: owner | receptionist | staff (+ staff_id link)
```

---

## 7. Domain rules (the important part — get these right)

### Money
- **All amounts are integer paise** (`₹500` = `50000`). Never use floats for money. Column suffix `_paise`.
- Format only at the edge, with `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })`.
- **The server always computes prices and amounts from the database.** Never trust an amount, price or duration sent by the client.

### Time
- Store instants as `timestamptz` (UTC). The salon operates in **`Asia/Kolkata` (IST)**. All business logic (opening hours, "today", slot generation, shifts) is done in IST via helpers in `lib/time.ts`.
- The VPS clock and the user's browser may not be in IST. Never rely on the process's local timezone.

### Locations (several studios of one salon)
*(Decided by the owner, 2026-12-16.)* Code and database say `location`; the UI says **studio** (URL parameter `studio`). Studios owned by someone else (a franchise) are a separate salon (§15).
- **Shared by the salon:** website, menu, customers, reviews, team logins, Razorpay account, booking and billing rules. **Per studio:** address and contact, opening hours, closed days, artists' shifts, bookings, cash drawer, bill numbers, and optionally a GSTIN, a billing address and its own price for a service.
- **A salon with one studio must look exactly as if this didn't exist**: no names, filters or extra steps (Settings → Studios, where a second is added, is the only trace). In public pages and emails "several" counts *open* studios (`catalog.locations`, `BookingPlace.several`); in the admin it counts all of them (`AdminScope.several`).
- **Blank details fall back** (`lib/locations.ts`, `server/billing.ts`): phone and WhatsApp to `site.ts`; address and map to `site.ts` only while it's the one open studio; GSTIN, billing address, bill prefix and cash float to `settings`. Each studio needs its own bill prefix, because it numbers its own bills.
- **A new studio starts closed** (`active = false`): its calendar page shows a checklist (`StudioSetupCard`: artists, hours, address, prices) with the button that opens it. `setLocationActive` refuses to open a studio where no bookable artist works (`no_artists`). Closing one hides it from customers and keeps its history.
- **Prices:** `priceAt` / `lowestPrice` in `lib/prices.ts`. Before a studio is picked, show the lowest with "from"; the server prices every booking at its studio.
- **Artists** work wherever their shifts say; one person can't be booked at two studios at once (the database constraint is per artist). Moving a booking keeps its studio. Leave and tips owed are per artist, across studios.
- **Travel time** (`settings.studio_travel_min`, default 30, 0 = off; owner, Settings → Studios, only shown with several): that many minutes stay free between an artist's bookings at two different studios, for customers and the front desk. It applies only when there really is a booking at the other studio. Availability leaves the gap out (`gapMin`); `lacksTravelTime` (`server/travel.ts`) checks it again, with the artist's row locked, in every transaction that places, moves or late-confirms a booking, because the no-overlap constraint can't see it. *(Decided by the owner, 2026-12-16.)*
- **Every write names its `locationId`.** `default_location_id()` is only for seed data and one-studio salons. Online, `resolveBookingLocation` refuses a missing studio once there are several, so a booking never lands at the wrong one.
- **Admin:** `getAdminScope` gives the studio being viewed (cookie `daybook_studio`, picked in the sidebar) for the calendar, new bookings and the day's money. **Artists** and **Services & prices** follow it too, with an "All studios" view (`StudioView`, `?studio=all`): artists with shifts there ("Add from your team" puts an existing artist there on chosen days and times; `fitShifts` in `lib/shifts.ts` leaves the rest of a split day at their other studio), and that studio's prices and number of artists per service. Any link to the calendar for a given artist or day must carry `?studio=<id>` (a `?booking=` link finds its own studio), or it opens the wrong studio's empty day. Bookings, bills, GST and reports have their own `?studio=` filter (default: all). A front desk login may be kept to one studio (`users.location_id`): other studios' bookings answer 404, except that a customer's history shows them read-only.
- **Links:** each studio's own booking link is `/book?studio=<slug>` (copy it in Settings → Studios).

### Booking amount
- Owner sets either a **fixed amount** or a **percentage** of the total in `settings`; a service may have `booking_amount_override_paise`. For multi-service bookings, use the largest applicable override, or the settings rule if none applies. Never exceed the total.
- **Percentage amounts round to the nearest ₹10** (half up: ₹246.80 → ₹250, ₹245 → ₹250, ₹244.99 → ₹240), so customers pay friendly UPI amounts. Fixed amounts and overrides are used as set. A positive amount never rounds down to ₹0 (it becomes ₹10). If rounding up would exceed the total, charge the total. Implemented in `lib/pricing.ts`. *(Decided by the owner, 2026-11-15.)*
- The computed amount is **snapshotted** on the booking (`amount_due_now_paise`). Changing settings never alters existing bookings.

### Availability
- A slot is offered only if **at least one technician** (or the chosen one) is:
  1. qualified for **all** selected services (`staff_services`),
  2. on shift for the whole interval `[start, start + total duration)`,
  3. not on approved leave, the salon is not closed that day,
  4. not overlapping any booking with status `confirmed`, or `pending` with `hold_expires_at > now()`.
- **Shifts on a date come from `staff_shifts_on(date)`** (SQL function): that date's own hours if it has any, else the usual week. Never query `staff_shifts` by weekday for a real date. "Does this artist belong to this studio" is `staff_works_at(artist, studio)` (usual week, or a changed day still to come).
- Customers (not `forAdmin`) also need: online booking not paused that day, and the artist bookable online at that studio (`staff_online_off`).
- Respect `lead_time_min` (no slots starting too soon) and `booking_window_days`.
- **One technician per booking** in phase 1 (multi-service = back-to-back with the same person).
- "Any available" assignment: the qualified, free technician with the fewest booked minutes that day; tie-break by `sort_order`.
- Availability logic lives in `server/availability.ts`, is a **pure function over loaded data** where possible, and **must have thorough Vitest coverage** (shift edges, closing time, leave, holds, today's lead time, IST midnight).

### Pausing online bookings
*(Decided by the owner, 2026-12-16.)* The owner or front desk pauses one studio or all from the calendar: today only, up to a date, or until turned back on (`locations.online_paused`, `online_paused_until` = last paused day; rules in `lib/pause.ts`). A dated pause ends by itself.
- Only customers are stopped: no new online bookings and no online moves *into* paused days. The front desk books as usual, bookings stay, a customer already holding a slot can pay, and customers can still cancel.
- Customers see why, until when, and how to call or WhatsApp (`PausedNotice`); the calendar shows a banner with "Turn back on".

### One date's own hours
*(Decided by the owner, 2026-12-16.)* Artist page → **Changed days** (owner and front desk; the usual week stays owner-only): an extra day, different times, or filling in at another studio, from today up to a year ahead. Undoing it puts the usual week back. Both show the bookings that would fall outside first. Changing the usual week never touches these dates. A front desk login kept to one studio changes only that studio's hours.

### Attendance (`server/attendance.ts`, rules in `lib/attendance.ts`)
*(Decided by the owner, 2026-12-16.)* Switched on per salon with `features.attendance`. UI words are **Clock in / Clock out** ("Check out" means billing). It never changes a booking or availability.
- **Who:** artists (by `staff_id`, so they need no login) on `/staff`, and the front desk (by `user_id`) on the calendar and `/admin/attendance`. The owner isn't tracked. The front desk has no planned shifts, so only days and hours are counted for them, never late or absent.
- **Location is a hint, not proof.** The phone's position is read once, on the tap, and compared with the studios' map pins (`locations.latitude/longitude`, Settings → Attendance). Only the verdict (`near | away | unsure | off | unset`) and the distance are saved, **never coordinates**. Nobody is blocked, and the person is told whatever the owner will see. Colleagues never see it: `getTeamToday` drops it unless `showPlaces`. `Permissions-Policy` allows `geolocation=(self)` for this.
- **Late** = more than `attendance_late_min` (10) after the day's first start; approved leave over the start moves it. Distance allowed: `attendance_radius_m` (150).
- **A working day** runs to 4 am (`clockDay`), so closing after midnight still counts for the evening before. A forgotten clock-out adds no hours until the owner fills it in.
- **Who may do what:** own tap = self; the front desk marks others at their studio right now (not themselves) and sees today plus their own month; the owner corrects any day and gets the month and its CSV; artists see their own month. Every time shows who set it if it wasn't their own tap (`in_via`/`out_via`).
- **Planned hours are saved per finished day** (`attendance_rota`, filled by `recordRota` from the every-minute job, or when a month is opened), because `staff_shifts` only knows the current week: changing it must not rewrite who was late last month. Counting starts the day attendance was first used.

### Seats (`/admin/seats`, rules in `lib/seats.ts`, data in `server/seats.ts`)
*(Decided by the owner, 2026-12-22; replaces the artist-based Seats page of 2026-12-21.)* Switched on per salon with `features.seats`. Owner and front desk do everything here.
- **A seat is a real chair or station**, in groups the front desk names freely ("Nails", "Pedicure", "Hair"), per studio. New seats are numbered after the group ("Nails 3", `nextSeatNames`), up to `MAX_GROUP_SEATS` (30) a group; renaming a group renames the seats still named after it.
- **Status is tapped by hand only**: Free / Occupied (optionally "free again in about" 15–90 min, stored as `free_at`) / On a break / Not in use. It **never changes bookings or availability**, and bookings never change it. Occupied and On a break lapse to Free on a new IST day (`seatNow`); Not in use stays.
- **Website:** a studio's seats show only once its "Show live on the website" switch is on (`locations.seats_public`, off by default) and the studio is open to customers; each seat can be hidden (`show_on_website`). The home page has a live section (after Services) and `/live` shows every seat; both poll `GET /api/seats` (rate-limited, `LIMITS.seatsPerIp`) every 20s and have a Book now link per group (`/book?studio=<slug>` with several studios). Outside opening hours they say "Closed right now". Customers never see hidden seats or who set a status.
- The board polls `GET /api/admin/seats/version` (`getSeatsVersion`) like the calendar, so two front-desk screens agree.

### Double-booking protection
- Enforced by the **database**, not just the app: `btree_gist` + an `EXCLUDE USING gist (staff_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&)` constraint on active bookings.
- Expired holds are flipped to `expired` inside the same transaction before inserting a new hold. Treat a constraint violation as "slot just taken" and return a friendly 409.

### Booking status lifecycle
```
pending (hold, ~15 min) ──payment captured──► confirmed ──► completed | no_show
   │                                              │
   └──hold expires──► expired                     └──► cancelled (refund per cancel window)
```
Walk-in/phone bookings created by admin start as `confirmed` with no payment.

### State machines (where each one lives)
Every status column is a state machine. Change a lifecycle in its module first, keep its tests and the migration's `check (status in …)` in step, and guard every write with the current status (`update … where status = <expected>`) so retries and races are no-ops.

| Machine | Column | Rules | Tests |
|---|---|---|---|
| Booking | `bookings.status` | `lib/booking-status.ts`: the full diagram, including system transitions; admin/staff actions are the `TRANSITIONS` table | `tests/server/booking-status.test.ts` |
| Payment | `payments.status` | `lib/payment-status.ts`: forward only; captured is settled. A repeat of the same capture returns its first outcome; a second payment on a paid order is flagged and never captured; a second order paid for the same booking is flagged with its own amount, so the owner refunds just the extra | `tests/lib/payment-status.test.ts`, `tests/server/payments.test.ts` |
| Refund | `refunds.status` | `lib/refund-status.ts`: creating → pending → processed, or → failed; processed/failed are final | `tests/lib/refund-status.test.ts`, `tests/server/refunds.test.ts` |
| Email outbox | `email_outbox.status` | `server/email.ts`: pending → sending → sent; a failure goes back to pending with backoff, then failed after `MAX_ATTEMPTS`; older than a day → expired; stuck in sending for 10 min → pending | `tests/server/notifications.test.ts` |
| Leave | `staff_leave.status` | requested → approved or rejected (front desk, `server/admin/staff-admin.ts`); a technician may withdraw (delete) only while requested | `tests/server/staff-portal.test.ts` |
| Bill | `bills.status` | `lib/billing.ts`: closed → void (owner, with a reason); both final. One closed bill per booking; a billed booking can't be reopened (admin or staff) until its bill is voided | `tests/lib/billing.test.ts`, `tests/server/billing.test.ts` |
| Attendance | `attendance` (one row per stretch of work) | `lib/attendance.ts` / `server/attendance.ts`: in → out; one open stretch per person and day (unique index), several finished ones. The owner can correct or remove any; the front desk only marks right now | `tests/lib/attendance.test.ts`, `tests/server/attendance.test.ts` |
| Day close | `day_closes` (one row per date and studio) | `server/money.ts` / `lib/drawer.ts`: not counted → counted; counting again replaces the count (front desk: today only; owner: any past day) | `tests/lib/drawer.test.ts`, `tests/server/money.test.ts` |
| Booking flow (client) | `step` (`ALL_STEPS`) in `components/booking/booking-flow.tsx` | studio (only with several) → services → artist → time → details → pay. Steps only go back through the progress bar; changing the studio drops services it doesn't offer; any change before paying clears the hold (`clearFrom`); `outcome` replaces the flow with the confirmation | none (Playwright later) |

### Payments (Razorpay)
1. Client asks server to hold a slot → server validates everything, creates a `pending` booking + Razorpay **order** for `amount_due_now_paise`, stores a `payments` row.
2. Client opens Razorpay Checkout with the `order_id`.
3. `/api/payments/verify` checks the checkout signature (`HMAC_SHA256(order_id|payment_id, key_secret)`, constant-time compare) to show the confirmation screen quickly.
4. **`/api/webhooks/razorpay` is the source of truth.** Verify `X-Razorpay-Signature` against the **raw request body** with the webhook secret. On `payment.captured` / `order.paid`, mark payment captured and booking `confirmed`.
5. **Idempotent everywhere**: webhooks retry and can arrive before or after `verify`. Use unique constraints on `rzp_order_id` / `rzp_payment_id` and conditional updates (`where status = 'pending'`).
6. A payment captured for an expired hold must not silently vanish: if the slot is still free, confirm it; otherwise flag it for owner review/refund.
7. Never log full payment payloads containing customer PII to stdout in production.
8. **Refunds** (`server/refunds.ts`, owner only): a `refunds` row is saved and the amount reserved in `payments.refunded_paise` (payment rows locked) *before* Razorpay is called, so a double click or race can't refund twice. A definite Razorpay rejection (4xx) marks it `failed` and releases the amount; a timeout leaves it `creating` for the webhook to settle. `refund.created/processed/failed` webhooks go through `applyRefundState`, which only moves forward (creating → pending → processed, or → failed) and also records refunds made in the Razorpay dashboard. `payments.status` stays `captured`; "paid net of refunds" is `amount_paise - refunded_paise`. Customers get a "refund started" email; a failed refund alerts the owner (bell + email) and flags the booking as refund due again.

### Notifications and email
- Booking events (`onBookingConfirmed`, `onPaymentNeedsReview`, `onBookingCancelled` in `server/notifications.ts`) run **inside the same transaction** as the change and write an in-app notification plus queued emails (`email_outbox`). Every row has a `dedupe_key`, so webhook retries never duplicate.
- Emails are sent by `server/email.ts` over SMTP: right after the response (`sendQueuedEmailsSoon()` via `after()`), and retried with backoff by `GET /api/cron/email` (Bearer `CRON_SECRET`, run every minute from the VPS crontab). Mail older than a day expires instead of arriving late. **Sending must never block or fail a booking.**
- Only online bookings notify; front-desk bookings were made in the admin. Customer emails go out only if they gave an email, with an .ics attached.
- Addresses on reserved test domains (`example.com`, `.test`, `.invalid`…, `lib/email-address.ts`) are never queued or sent: demo customers use them, and bounces hurt the sender domain. Tests use `@mail.daybook-tests.in`.
- **Reminders** (`server/reminders.ts`, phase 2; owner chose "email, 24h before"): the per-minute cron job queues one email for each confirmed booking starting within `REMINDER_HOURS` (24), skipping bookings made less than 24h ahead (they just got their confirmation) and anything under 2h away. The outbox key `reminder:<booking id>:<start epoch>` makes it send once per start time, so a moved booking is reminded about its new time. The email says what the customer can still change *at that moment*, per the cancellation policy. Email only for now; WhatsApp/SMS would need a paid provider.

### Billing at the counter (`server/billing.ts`, maths in `lib/billing.ts`)
- The front desk finishes a visit with **Check out** (`/admin/bookings/[id]/checkout`), which closes a numbered bill and marks the booking completed in one transaction (the booking row is locked). The admin booking panel no longer offers "Mark completed"; artists still mark visits done in the staff portal, which flags them **to bill** (`AdminBooking.toBill`, only for visits since `settings.billing_since`).
- Order: lines → subtotal → discount (₹ or whole %, spread over the lines) → GST per line → total rounded to ₹1 ("Round off") → minus what was paid online, plus tip = paid now as UPI / cash / card (must add up exactly). Booked services keep their snapshot price; services added at the counter use today's menu price; custom items are allowed. The server recomputes everything.
- GST (owner, Settings → Billing and GST): `regular` = tax invoice at 18%, CGST + SGST (place of supply = the salon's state from the GSTIN); `composition` = bill of supply, no tax; `none` = plain bill. Menu prices include GST by default. A GST mode without a GSTIN blocks billing. Bills snapshot these settings, so reprints never change. *(Decided by the owner, 2026-12-14; a CA should confirm before a real salon goes live.)*
- Discounts: the front desk up to `front_desk_max_discount_percent` (default 10%), the owner any; a discount needs a reason. Tips go to an artist and aren't part of the bill's value.
- Numbers: `PREFIX/2627/0001`, consecutive per studio and financial year (April–March) from `invoice_counters` inside the same transaction; ≤ 16 characters. A closed bill never changes: the owner voids it (number kept, shown VOID) and the visit is billed again.
- Receipts: `/receipt/<bill id>?k=<HMAC>` (`receiptKey` in `server/billing.ts`), private like the manage link, printable on A4 or an 80mm thermal roll, shareable on WhatsApp. If more was paid online than the bill, checkout refuses until the owner refunds the difference.

### Money at the counter (`/admin/money`, `server/money.ts`, rules in `lib/drawer.ts`)
- **End of day**: a day's bills belong to the IST day they were closed on. Takings by method (UPI, cash, card, plus online booking amounts applied), GST, discounts, tips per artist, the bills (void ones listed apart, never counted) and visits that started but weren't billed. Printable.
- **Cash drawer**: expected = opening float (`settings.cash_float_paise`) + cash on bills − tips paid out. Closing the day saves the count in `day_closes` (one per date; counting again replaces it), with the figures as they were, so a later void doesn't rewrite a counted day. A difference needs a note. The front desk sees and closes **today only**; the owner sees and closes any past day.
- **Tips** (`settings.tips_payout`, owner chooses; *decided by the owner, 2026-12-14*): `daily` = artists take the day's tips from the drawer at closing, so expected cash drops by them; `later` = tips stay in the drawer and the owner marks each artist's owed tips paid (`tip_payouts`, settles everything up to that moment; refused if the amount changed since it was shown).
- **Bills** (owner): every bill with date/status/method/search filters and a CSV (`GET /api/admin/money/bills`). **GST** (owner): the financial year by month: bill count, first/last number, void numbers, taxable value, CGST, SGST, total, and a CSV for the CA (`GET /api/admin/money/gst?fy=`).
- The Today page's "Taken today" = online captured today + cash/UPI/card on bills closed today.

### Reports (`/admin/reports`, owner only; phase 3)
- Queries live in `server/reports.ts`, pure range/bucket/comparison rules in `lib/reports.ts` (tested). A booking counts in the period its appointment **starts** in (IST).
- **Revenue = what the bills for visits marked done came to before GST** (after discounts, without tips). A done visit without a bill (before `billing_since`, or its bill voided) counts at its booked price (snapshots) with GST taken out per today's settings, and visits since billing began are flagged. "Still to come" = confirmed and not yet started, valued the same way. Past bookings nobody marked are flagged. "Collected online" = captured booking amounts minus refunds. Counter takings by method, discounts, GST and tips come from the bills. With a category filter, values count only that category's services (bill lines) and the bill-wide figures aren't shown.
- Utilisation = booked minutes ÷ shift minutes (minus closures and approved leave). Rates compare in percentage points.
- A period still in progress compares only its days so far with the same days of the previous period (`comparisonRanges`), so a half-finished month never looks like a drop.
- Chart colours are `--chart-1..3` in `globals.css` (validated for colour blindness, light and dark); every chart has a table view or printed values.

### Customers
- Phone is the identity. Normalise to 10 digits (strip `+91`, `91`, leading `0`), must match `^[6-9]\d{9}$`.
- **Each booking keeps the email typed for it** (`bookings.customer_email`); every customer email about that booking (confirmation, reminder, refund, changes) goes there, and a booking made without an email gets none. The customer record keeps the first email given for that phone and is never overwritten by a later booking: anyone can type any number, and that mustn't redirect someone else's emails or manage links. Front-desk bookings store no email.
- **Manage-booking link** (`/booking/<code>?k=<key>`, phase 2): customers never log in, so each online booking has a private link. The key is an HMAC of the booking id (`server/manage-link.ts`, keyed by `BETTER_AUTH_SECRET`): nothing is stored, any email can rebuild it, and a wrong key looks like an unknown booking. It's in the confirmation email (button + .ics description) and on the confirmation screen.
- What customers may do there follows the cancellation policy (`lib/customer-changes.ts`): **cancel** any time before the start; outside `cancel_window_hours` the booking amount is **refunded automatically** (`refunds.source = 'auto'`), inside it it's kept. **Reschedule** only outside the window, at most `MAX_CUSTOMER_RESCHEDULES` (2) times, keeping the same services, prices and durations (snapshots); same artist by default, any qualified artist if the customer allows. Moves notify the front desk (`booking_rescheduled`) and email a new .ics with the same UID and a higher `SEQUENCE`. Public routes live in `app/api/bookings/manage/*` and are rate-limited (`LIMITS.managePerIp`).
- Notification/email `dedupe_key`s always include the booking id, so tests (and support) can find every event for a booking.

---

## 8. Auth and permissions

- Better Auth with database sessions. **No public sign-up.** Owner creates receptionist and staff accounts.
- Roles: `owner` (everything), `receptionist` (bookings, calendar, walk-ins, optionally at one studio only; no settings, no refunds), `staff` (own bookings only).
- **Every admin/staff route handler checks the session and role on the server.** `proxy.ts` (formerly middleware) is only a convenience redirect, not the security boundary.
- Staff queries are always scoped `where staff_id = <session staff_id>`. Customer phone numbers are hidden from staff unless a setting allows it.
- Only `owner` can refund, change prices, change booking-amount settings, manage users, or see **Reports**.
- **Role split (decided by the owner, 2026-11-16):** `owner` = everything. `receptionist` (front desk) = bookings, walk-ins, artists' **leave**, **closures**, and website content (**portfolio, Instagram, reviews**); artist profiles/skills/weekly shifts are read-only for them, but they may change one date's hours and pause online bookings. Owner-only: services and prices, settings and opening hours, artist profiles/skills/shifts, team logins. Constants: `OWNER_ONLY` / `FRONT_DESK` in `server/admin/http.ts`.
- Every admin API route is wrapped in `adminRoute({ roles, body }, handler)` (`server/admin/http.ts`): it checks the role, zod-parses the body, validates `[id]`, and maps `AdminError` to a clean JSON error. Admin writes that affect the public site call `refreshPublic("catalog" | "content")`.
- Changes that would strand existing bookings (shifts, one date's hours, leave, closures) return `{ saved: false, clashes }` first; the UI shows them and resends with `force: true`.
- **Staff portal** (`/staff`): technicians sign in at `/admin/login` like everyone else and land on `/staff`; their login must be linked to an artist profile (`users.staff_id`). Pages use `requireStaffPageUser()`, API routes `staffRoute()` (`server/admin/http.ts`), and every query in `server/staff-portal.ts` is scoped to the session's `staffId`. Another artist's booking answers 404, never 403.
- Technicians may mark their own bookings **done / no-show** (and undo) only once the appointment has started and for 7 days after (`staffActions` in `lib/booking-status.ts`). They never cancel: cancellations, refunds and customer contact stay with the front desk.
- **Leave requests:** technicians request (`status = 'requested'`, at most 5 open), the front desk approves or declines with an optional note (`/admin/staff`, clash preview on approve). Only approved leave blocks availability. A request notifies the admin bell (`leave_requested`, in-app only); a technician can withdraw it until it's answered.
- Rate-limit login and any OTP endpoints. Firing a staff member = deactivate the user and delete their sessions.
- **Passwords:** everyone changes their own from the account menu (admin) or the key icon (staff portal), via Better Auth's `/change-password` (needs the current password, 5 tries/min, signs out their other devices; `components/admin/change-password.tsx`). A forgotten password is reset by the owner in Team logins; there is no emailed reset link.
- Better Auth only accepts requests whose Origin matches `SITE_URL`. Set `SITE_URL` to the real public origin in every environment, or login fails with `INVALID_ORIGIN`.
- Better Auth's tables (`users`, `sessions`, `accounts`, `verifications`, `rate_limits`) are created by dbmate migrations, never by Better Auth itself. Their naming lives in `lib/auth-schema.ts`.
- Pure rules that both the server and the UI need (e.g. `lib/booking-status.ts`) live in `lib/`, not `server/`.

---

## 9. Security checklist (apply to every change)

- zod-validate every request body and query param.
- Parameterised SQL only.
- No secrets in client bundles, logs, or git. `.env*.local` is gitignored; `.env.example` lists every variable with no values.
- Uploaded images: check MIME type and size, re-encode/resize server-side, random filenames, never trust the original name. Implemented in `server/uploads.ts`: decoded with sharp (not trusted by extension), resized to ≤1600px, WebP, **all metadata stripped (incl. GPS)**, stored on the VPS disk under `UPLOAD_DIR` (default `./storage/uploads`, gitignored) and served by `app/uploads/[...path]/route.ts`. **Back up `UPLOAD_DIR` together with the database.**
- Category cover photos (`service_categories.image_path`, set in Services & prices → Categories) decide which categories get a photo tile on the home page; categories without one only appear as menu tabs. The hero photo is `heroImage` in the salon's `site.ts`. Sample category photos live in `public/site/`.
- Service photos (`services.image_path`) use upload kind `services`, which only the owner may upload (prices and services are owner-only). The seed points them at `/placeholders/*.svg`.
- File-system calls on runtime paths (like `UPLOAD_DIR`) need `/*turbopackIgnore: true*/`, or the build traces the whole project into the deploy output.
- Instagram embeds: accept only `https://www.instagram.com/(p|reel)/<id>/` URLs; validate before storing.
- Return generic error messages to clients; log details server-side.
- Public endpoints are rate-limited in Postgres (`server/rate-limit.ts`, `LIMITS`): hold 50/10 min per IP + 6/hour per phone, payment start 100/10 min per IP, availability 600/min per IP. Keep the per-IP ones roomy: salon Wi-Fi and mobile networks put many customers behind one IP. Client IP comes from proxy headers, so **the app must only be reachable through Nginx/Cloudflare, never directly** (it listens on 127.0.0.1:3100; Nginx overwrites `X-Real-IP`/`X-Forwarded-For` and clears `CF-Connecting-IP`). Add Cloudflare Turnstile if spam still appears.
- Security headers live in `lib/security-headers.ts` (applied in `next.config.ts`). The CSP follows Next's "without nonces" setup on purpose: nonces would force dynamic rendering and break partial prerendering. Every external origin is allow-listed explicitly (Razorpay, Instagram, Google Maps). **Adding a third-party script, frame or API means updating the CSP and re-testing a Razorpay payment.**
- Policy pages (`/privacy`, `/terms`, `/cancellation-policy`, `/contact`) must describe what the system actually does. Change them when behaviour changes (new data collected, new processor, refund rules).

---

## 10. UI and UX rules

- **Follow `DESIGN.md`.** It was written for a dense dashboard (originally a Vite app): ignore its `index.html` / `#root` / `src/...` references and apply it through Next.js (`app/globals.css`, `next/font`, `lib/motion.ts`). Use `useReducedMotion()` in every animated component.
- Mobile-first: design at 360–390px width, then scale up. No horizontal scroll on any page.
- Tap targets ≥ 44px. Forms use correct `inputmode`/`autocomplete` (`tel`, `email`, `name`).
- Prices always shown in INR (`₹1,200`), durations as `1h 30m`, dates as `Sat, 15 Nov`, times in 12-hour IST (`4:30 pm`).
- Instagram embeds load **lazily behind a thumbnail facade** (load the real embed only on tap) so the landing page stays fast on 4G.
- Every async action has loading, success and error states. Payment failures must tell the user clearly whether they were charged.
- **Reuse `components/ui/` before writing new UI.** New shared components go there and get an example on the dev-only `/kit` page (`app/kit/`).
- Dark mode toggles the `dark` class on `<html>` (never on a wrapper div), so portalled overlays inherit it.
- **Landing page look** (owner's inspiration, 2026-11-17): the page is grey (`bg-canvas`) and every section is a white rounded panel (`PageSection`). Headings are two-tone (`<Muted>` for the second half), labelled `/Services` (`SectionLabel`), with the lead and actions on the right from `md`. The hero is one wide rounded photo with text, artist faces and category pills over it. Services open with a photo tile per category.
- **One folder per salon:** name, brand colours, logo, hero headline and contact details live in `salons/<salon>/site.ts` (fields explained in `lib/salon-config.ts`). Code reads them as `site` from `@/lib/site` (`brandCss()` injects the colours in the root layout). Never hardcode the salon name, city or brand colours elsewhere, including emails, Razorpay Checkout, the OG image and `global-error.tsx`. The logo starts as a transparent PNG at `salons/<salon>/logo.png`; `npm run brand:icons -- <salon>` builds the header wordmark, admin mark and icons next to it and writes `logo.ts`. They're static imports, so Next names the served files by content and a new logo never shows an old cached one.
- **Demo mode** (`features.demoMode` in `salons/demo/site.ts`, `lib/demo.ts`): a "demo / test payments" strip on every page (in the admin it sits at the top of the content column, so the sticky full-height sidebar isn't pushed below the screen) and Razorpay test hints at checkout. For the sales demo only, never for a real salon. Demo bookings' payments use fake ids (`pay_demo…`) that Razorpay doesn't know, so in demo mode their refunds complete inside the app without calling Razorpay (`isSamplePayment` in `lib/demo.ts`); a real test-mode booking still refunds through Razorpay.
- The admin/staff dark-mode and sidebar-collapse script runs once from the root layout `<head>` (`lib/admin-theme.ts`), never from a nested layout: React re-renders those on the client, where inline scripts don't run. The collapsed desktop sidebar is `<html data-sidebar-collapsed>`; style it with the `rail:` variant (only inside the desktop `[data-rail]` sidebar, never the mobile drawer). It toggles from the page header button, a click on the sidebar's edge, or ⌘B / Ctrl B. Collapsing animates only the aside's width: the panel inside keeps its full width, icons stay put and text fades (`FADE` in `admin-shell.tsx`), so keep new sidebar rows on that pattern.
- The day calendar is **live**: it polls `GET /api/admin/schedule/version` (a fingerprint from `getScheduleVersion` in `server/admin/bookings.ts`) every 15s while the tab is visible and calls `router.refresh()` when it changes, never mid-drag. Anything new that shows on the calendar must also change that fingerprint.
- Every admin/staff segment has a `loading.tsx`, so a click shows a skeleton instantly while the page's data loads. Add one to any new route group.
- Grid/flex children that contain horizontal scrollers need `min-w-0`, or they push the page wider than the phone.
- Accessibility: semantic HTML, labelled inputs, visible focus states, alt text on portfolio images, sufficient contrast.

---

## 11. Code style

- TypeScript `strict`; no `any` (use `unknown` + zod). No non-null assertions to silence errors.
- Small, named functions. Domain logic in `server/`, not inside route handlers or components. Route handlers are thin: parse → authorise → call domain → respond.
- Named exports, except where Next.js requires default exports (pages, layouts).
- Comments explain **why**, not what.
- No dead code, no commented-out code, no `console.log` left behind (use a small logger in `lib/`).

---

## 12. Testing

- Vitest unit tests are **required** for: availability, booking-amount calculation, pricing, phone normalisation, IST time helpers, Razorpay signature verification, booking status transitions.
- Tests that need Postgres use a separate test database (`DATABASE_URL_TEST`), never the dev or prod one. Test files run serially (`fileParallelism: false`) because they share global tables; tests that create bookings clean up their notifications/emails with `cleanupBookingEvents()`.
- Fix the code, not the test, unless the test is wrong, and say so.

---

## 13. Working agreement for agents

- **Read before writing.** Check existing code and this file before adding anything new.
- Stay inside the requested task and phase. If you notice something else worth doing, mention it; don't do it.
- Never run destructive commands against a real database (drop, truncate, mass delete), never touch production, and never commit secrets. **On the laptop, one `DATABASE_URL`** (the Supabase demo database, also used by the demo on the server) is used by the app, migrations, seed and `admin:create-user`. Tests use only the local `DATABASE_URL_TEST` / `DATABASE_MIGRATION_URL_TEST`, and `vitest.config.mts` refuses to start unless both are a local `*_test` database. The demo connects as Supabase's `postgres` user; client salons get a separate app user that can't change the schema (`deploy/new-salon.sh`).
- Do not commit or push unless asked.
- When unsure about a business rule (pricing, refunds, cancellations, staff permissions), **ask** rather than invent one.
- At the end of a task, report: what changed, how you verified it (commands + results), and anything left undone.

---

## 14. Phases

- **Phase 0 — Setup:** repo, tooling, env, database, migrations.
- **Phase 1 — Launch:** public site, booking + Razorpay, owner admin, notifications, deploy.
- **Phase 2 — Staff and operations:** staff login/portal, leave requests, refunds, customer self-cancel link, reminders.
- **Phase 3 — Growth:** seniority pricing, reports, several studios per salon, multi-technician simultaneous bookings.

Build only what belongs to the current phase.

---

## 15. Many salons, one codebase

*(Decided by the owner, 2026-12-15: a separate site per client on a monthly retainer, not a shared multi-tenant app.)*

- **Never copy the code or keep a branch per salon.** `main` is what every salon runs; a branch is only for work in progress.
- **Which salon** is fixed at build time by `SALON` (default `demo`): `next.config.ts` points `@salon/site` at `salons/<SALON>/site.ts`, so one salon's details never end up in another's site. Don't import from `salons/` directly; use `site` from `@/lib/site`.
- **A feature only some salons want** gets a switch in `SalonFeatures` (`lib/salon-config.ts`), built once and turned on per salon. Check it on the server as well as in the UI. Don't write `if (salon === "…")`.
- Things the owner edits day to day (prices, staff, photos, settings) belong in the admin and database, not in `salons/`.
- **Nothing about one salon goes in shared code, the starter data or another salon's folder.** No secrets in `salons/`: those are in the server's `~/salons/<salon>/.env.production.local`.
- **Migrations** run on each salon's database when it's deployed, before the build (which reads the database) and the switch, so they must also work with the release that's still live (add first, remove in a later release).
- `tests/lib/salons.test.ts` checks every salon's file (colours, readable buttons, demo mode off). Other tests run as the demo salon.

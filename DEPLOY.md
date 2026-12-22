# Deploying Daybook

- **The demo** (`daybook.cembers.in`): sections 1–8, done once.
- **A client's salon** (`<salon>.cembers.in`): [Adding a salon](#adding-a-salon). Every salon runs this same code.
- **After a change:** [Updating](#updating).

## Cheat sheet

**On your laptop:**

| I want to… | Run |
|---|---|
| Save my work to GitHub (doesn't change any live site) | `git add -A && git commit -m "what changed" && git push` |
| Update the demo's database, if there are new migrations (before deploying it) | `npm run db:migrate` |
| Start a new salon's folder | `npm run salon:new -- glambykaizen --name "Glam by Kaizen"` |
| Preview the app as that salon | `SALON=glambykaizen npm run dev` |

**On the server** (a deploy always takes the latest `main` from GitHub):

| I want to… | Run |
|---|---|
| Put the latest version on the demo | `bash ~/daybook/deploy/deploy.sh demo` |
| Put the latest version on a client's site | `bash ~/daybook/deploy/deploy.sh glambykaizen` |
| Undo the last deploy | `bash ~/daybook/deploy/deploy.sh glambykaizen rollback` |
| Set up a new client (once) | `bash ~/daybook/deploy/new-salon.sh glambykaizen "Glam by Kaizen"` |
| Apply changed settings or keys | `bash ~/daybook/deploy/restart.sh glambykaizen` |
| Back up a client's database now | `bash ~/daybook/deploy/backup.sh glambykaizen` |
| See errors | `pm2 logs salon-glambykaizen` (the demo: `pm2 logs daybook`) |

Always deploy the demo first, look at it, then the clients one by one.

**The first deploy after the multi-salon change** still uses the server's older script, so run it
without a name: `bash ~/daybook/deploy/deploy.sh`. From then on, use the commands above.

**The several-studios release** changes how bills and the cash drawer are stored, so the version
before it can't bill once the database is updated. For the demo, run `npm run db:migrate` on your
laptop and deploy **straight after**; for clients the deploy does both. Don't `rollback` past it.
To show two studios on the demo, also reload its sample data from your laptop (this wipes the demo's
services, artists, bookings and content; logins stay):

```bash
npm run db:seed -- --yes && npm run db:demo
```

## The demo

Target: **https://daybook.cembers.in** on the existing VPS (Nginx + PM2, next to the other apps),
with the database on **Supabase** (Mumbai). Nothing here changes the other apps on the server.

| Piece | Where |
|---|---|
| App | VPS, PM2 process `daybook`, port **3100** on 127.0.0.1 only |
| Code | `~/daybook-releases/<time>-<commit>`, one folder per deploy; `~/daybook` links to the live one (see [Updating](#updating)) |
| Server settings | `~/daybook-shared/.env.production.local`, linked into every release |
| Web server / HTTPS | Existing Nginx + Let's Encrypt (certbot) |
| Database | Supabase Postgres (Session pooler): one `DATABASE_URL`, the same on your laptop and the server |
| Photos | VPS disk, `/home/ubuntu/daybook-data/uploads` |
| Emails + reminders | Resend (SMTP), sent by a crontab job every minute |

Secrets live only in `.env.local` (laptop) and `~/daybook-shared/.env.production.local` (server).
Neither is in git.

---

## 1. Database (Supabase): done once, from your laptop

1. Supabase → **Project Settings → Data API**: turn it off. Daybook talks to Postgres directly;
   leaving it on would let anyone with the project's public key read the tables.
2. Supabase → **Connect → Connection string → Session pooler** (works on any network; the "Direct
   connection" is IPv6-only and times out on many networks). In `.env.local`:
   ```bash
   DATABASE_URL=postgresql://postgres.tphupoyulxbuqbucmqor:<database password>@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require
   ```
   - Remove the `[ ]` around the password. Write `@` in the password as `%40` (`:` → `%3A`, `/` → `%2F`, `#` → `%23`).
   - Forgot the password? Project Settings → Database → **Reset database password**.
   - A few wrong passwords get your IP blocked: unblock it under Database → **Network Bans**.
3. Set it up:
   ```bash
   psql "$DATABASE_URL" -f db/supabase-setup.sql   # or paste the file into Supabase's SQL Editor
   npm run db:migrate                              # create the tables
   npm run db:seed -- --yes                        # services, artists, shifts (wipes those first)
   npm run db:demo                                 # sample bookings around today (re-run before a pitch)
   npm run admin:create-user -- --role owner --name "Your Name" --email you@cembers.in
   ```
   The last command creates **your admin login** (the email + password you sign in with at
   `/admin/login`). It asks for the password twice, hidden.

✅ Already done for project `tphupoyulxbuqbucmqor`, except your admin login.

## 2. Email (Resend)

1. resend.com → **API Keys** → create one (shown once, starts with `re_`).
2. To email customers: **Domains → Add domain** `cembers.in`, add the DNS records it shows where
   `cembers.in` is managed, wait for *Verified*. Until then Resend only delivers to your own
   Resend address, sent from `onboarding@resend.dev`.

## 3. DNS

Where `cembers.in` is managed: an **A record** `daybook` pointing to the VPS's IPv4 address.

## 4. Server

```bash
cd ~ && git clone <your repo URL> daybook
mkdir -p ~/daybook-data/uploads ~/daybook-shared
nano ~/daybook-shared/.env.production.local   # paste the settings below
chmod 600 ~/daybook-shared/.env.production.local
bash ~/daybook/deploy/deploy.sh               # builds, checks and starts it under PM2
```

`~/daybook-shared/.env.production.local`:

```bash
DATABASE_URL=<same as your laptop's DATABASE_URL>
SITE_URL=https://daybook.cembers.in
UPLOAD_DIR=/home/ubuntu/daybook-data/uploads
BETTER_AUTH_SECRET=<openssl rand -base64 32>
CRON_SECRET=<openssl rand -hex 24>
RAZORPAY_KEY_ID=<rzp_test_…>
RAZORPAY_KEY_SECRET=<test secret>
RAZORPAY_WEBHOOK_SECRET=<from step 6>
SMTP_HOST=smtp.resend.com
SMTP_PORT=465
SMTP_USER=resend
SMTP_PASS=<Resend API key>
EMAIL_FROM="Daybook <bookings@cembers.in>"
OWNER_NOTIFY_EMAILS=<your email>
```

- `SITE_URL` must be exactly the public address, or sign-in fails.
- Settings take effect after `pm2 restart daybook`. The demo strip comes from `salons/demo/site.ts`, not from here.

## 5. Nginx + HTTPS

```bash
sudo cp deploy/nginx/daybook.cembers.in.conf /etc/nginx/sites-available/
sudo ln -s /etc/nginx/sites-available/daybook.cembers.in.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx     # -t checks first, so the other sites stay up
sudo certbot --nginx -d daybook.cembers.in       # HTTPS + http → https redirect
```

## 6. Razorpay (test mode)

Dashboard → Webhooks → Add: URL `https://daybook.cembers.in/api/webhooks/razorpay`, events
`payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.created`,
`refund.processed`, `refund.failed`. Put its secret in `RAZORPAY_WEBHOOK_SECRET` (in
`~/daybook-shared/.env.production.local`), then `pm2 restart daybook`.

## 7. Every-minute job (emails, reminders)

`crontab -e` and add:

```cron
* * * * * curl -fsS -H "Authorization: Bearer <CRON_SECRET>" http://127.0.0.1:3100/api/cron/email > /dev/null
```

## 8. Know when a site goes down

Nothing on the server can tell you the server is down, so use a free outside checker such as
[UptimeRobot](https://uptimerobot.com). Add one monitor per salon, checking every 5 minutes:

- URL: `https://daybook.cembers.in/api/health`, type HTTP(s), alert to your email or phone.

It answers `200` when the site and its database both work, and `503` when the database doesn't. Don't
check the home page instead: it's cached, so it keeps loading when nobody can book.

---

# Adding a salon

Each client gets their own site, database, photos, logins and Razorpay account. The examples use
`glambykaizen`: a short name in small letters, which also becomes the web address.

## Once per server

Before the first client:

1. **Deploy the demo**, so the server has these scripts: `bash ~/daybook/deploy/deploy.sh`
2. **Postgres**, for the clients' databases (the demo stays on Supabase):
   ```bash
   sudo apt update && sudo apt install -y postgresql
   sudo -u postgres psql -c "select version()"     # answers = it's running
   ```
   It listens only on the server itself by default. Leave it that way.
3. **dbmate**, which creates and updates the tables (on an ARM server: `dbmate-linux-arm64`):
   ```bash
   sudo curl -fsSL -o /usr/local/bin/dbmate https://github.com/amacneil/dbmate/releases/latest/download/dbmate-linux-amd64
   sudo chmod +x /usr/local/bin/dbmate && dbmate --version
   ```
4. **Emails and nightly backups**, for all salons, now and later. `crontab -e` and add (the backup
   time is the server's clock; 21:30 UTC is 3:00 am in India):
   ```cron
   * * * * * bash $HOME/daybook/deploy/cron.sh
   30 21 * * * bash $HOME/daybook/deploy/backup.sh >> $HOME/salons/backup.log 2>&1
   ```
5. **Backups off the server.** Without this, losing the server loses the backups too. Install
   [rclone](https://rclone.org), run `rclone config` to connect e.g. Google Drive as `gdrive`, then:
   ```bash
   echo "BACKUP_REMOTE=gdrive:salon-backups" > ~/salons/backup.env
   bash ~/daybook/deploy/backup.sh      # then check the files are there
   ```
   Customers' names and numbers are in these, so use an account only you can open.

Check `node --version` is 22.18 or newer (`create-login.sh` needs it).

## For each client

**On your laptop:**

1. Create their folder and fill in `salons/glambykaizen/site.ts`:
   ```bash
   npm run salon:new -- glambykaizen --name "Glam by Kaizen"
   ```
2. Put their logo (transparent PNG) at `salons/glambykaizen/logo.png`, then
   `npm run brand:icons -- glambykaizen`.
   If they want attendance (clocking in and out), set `attendance: true` under `features` in their `site.ts`.
   If they want live seats (a board of their chairs the front desk taps, shown on the website), set `seats: true`.
3. Look at it with `SALON=glambykaizen npm run dev` (it shows the demo's services and bookings),
   run `npm test`, then commit and push to `main`.

**DNS:** an A record `glambykaizen` pointing to the server.

**On the server:**

4. Set it up. This makes the database, settings, secret keys and a free port, and prints the
   commands for the next steps with the right names filled in:
   ```bash
   bash ~/daybook/deploy/new-salon.sh glambykaizen "Glam by Kaizen"
   ```
   For their own domain, add it at the end: `… "Glam by Kaizen" glambykaizen.com`
5. Add their Razorpay keys and alert emails to `~/salons/glambykaizen/.env.production.local`.
6. `bash ~/daybook/deploy/deploy.sh glambykaizen`
7. Create the owner's login, then Nginx and HTTPS, as printed.

**Razorpay (the client's own account):** they sign up and complete Razorpay's verification
themselves, so ask for this first. In their dashboard: API keys, and a webhook to
`https://glambykaizen.cembers.in/api/webhooks/razorpay` with the same events as the demo
([section 6](#6-razorpay-test-mode)). Start with test keys; switch to live keys (and a live webhook)
once a test booking works. After each change: `bash ~/daybook/deploy/restart.sh glambykaizen`

**Before handing over:**

- In the admin: services and prices, artists with their skills and shifts, opening hours, booking
  amount and cancellation rules, billing and GST, portfolio photos.
- If attendance is on: set each studio's spot in Settings → Attendance, give artists and the front desk their logins,
  and make sure the team is told their location is checked when they clock in.
- Read their policy pages (`/privacy`, `/terms`, `/cancellation-policy`, `/contact`): the legal name
  and contact details must be right.
- Add an uptime check for `https://glambykaizen.cembers.in/api/health`
  ([section 8](#8-know-when-a-site-goes-down)).
- Make one real booking with live keys, see it in the admin and the emails, then refund it.

## Where a salon lives on the server

| In `~/salons/glambykaizen/` | |
|---|---|
| `.env.production.local` | Settings and keys. After a change: `bash ~/daybook/deploy/restart.sh glambykaizen` |
| `owner.env` | Database owner login, for updates and backups only |
| `uploads/` | Photos |
| `backups/` | Last 14 days of database backups |
| `releases/`, `current` | The code; `current` links to the live release |

Logs: `pm2 logs salon-glambykaizen`. Keep a copy of both env files in your password manager: they
aren't in the backups, and without `BETTER_AUTH_SECRET` old booking and receipt links stop working.

**How many fit:** each salon needs about 2 GB of disk and its own running app (restarted if it
passes 700 MB of memory). Check `pm2 list` and `df -h` before adding one. Postgres allows 100
connections by default and a busy salon can use 15, so raise `max_connections` after about 5 salons.

## Restoring a backup

This replaces everything in that salon's database with the backup, so anything newer is lost.
Make a fresh backup first (`bash ~/daybook/deploy/backup.sh glambykaizen`), then:

```bash
pm2 stop salon-glambykaizen
( set -a; . ~/salons/glambykaizen/owner.env; set +a
  pg_restore --clean --if-exists --single-transaction -d "$PGDATABASE" ~/salons/glambykaizen/backups/<file>.dump )
pm2 start salon-glambykaizen
```

---

# Updating

```bash
bash ~/daybook/deploy/deploy.sh demo                    # the latest main, on the demo first
bash ~/daybook/deploy/deploy.sh glambykaizen            # then a client
bash ~/daybook/deploy/deploy.sh glambykaizen rollback   # back to the release before the live one
```

Only the named salon changes; the others stay on the version they have until you deploy them.
Without a name it's the demo. A rollback changes the code, not the database.

Never build inside the live folder (`git pull && npm run build` in `~/daybook`): the build
replaces `.next` under the running app, which then serves pages whose scripts fail to load. If the
build fails or the restart never happens, the site stays blank until someone notices.

What `deploy.sh` does instead:

1. Clones `main` into a new folder in the salon's releases (`~/daybook-releases/` for the demo) and links
   its settings into it.
2. Runs `npm ci` there. **The live site keeps running.**
3. For a client's salon with database changes: backs up its database, then applies them. This comes
   before the build because the build reads the database to make the public pages.
4. Runs `npm run build`. If it fails, the folder is deleted and the live site carries on. Database
   changes from step 3 stay; they're written to work with the live release too.
5. Starts the new build on port **3199** and loads `/`, `/book`, `/admin/login` and every script
   and stylesheet the home page links. Any failure stops here, again without touching the site.
6. Points `current` (`~/daybook` for the demo) at the new folder and restarts PM2 (a second or two of downtime, as before).
7. Checks the live app on its own port the same way. If it doesn't pass, it switches back to the previous
   release on its own and deletes the new one.
8. Keeps the newest 3 releases (each about 650 MB, mostly its own `node_modules`: keep ~2 GB free)
   and never deletes the live one or the one before it.

Deploying the commit that's already live does nothing; `FORCE=1 bash ~/daybook/deploy/deploy.sh demo`
rebuilds it anyway (e.g. to show reloaded sample data straight away). Don't `git pull` in `~/daybook`:
it changes the files but not the running site, and the deploy gets the latest code itself. Only one
deploy runs at a time on the server; if one was killed halfway, remove `~/.daybook-deploying`.

**First run of the demo on a server set up the old way** (`~/daybook` is a plain checkout): get the script
with `cd ~/daybook && git pull` (this doesn't touch the running app), then run
`bash ~/daybook/deploy/deploy.sh`. It moves the old checkout to
`~/daybook-releases/00000000-000000-first`, links `~/daybook` to it, copies its
`.env.production.local` to `~/daybook-shared/`, and then deploys as usual.

New migrations for the **demo**: `npm run db:migrate` from your laptop (same `DATABASE_URL`), before
deploying it. Clients' databases are updated by their deploy.

The scripts run from `~/daybook`, the demo's live release, so a change to a script in `deploy/` works
for clients only after the demo has been deployed.

## Check the demo works

- `https://daybook.cembers.in` shows the site with the demo strip.
- Sign in at `/admin/login` with your admin login; the calendar shows today's demo bookings.
- Book with the test UPI ID `success@razorpay`; the booking appears in the admin bell.
- `pm2 logs daybook` shows no errors.

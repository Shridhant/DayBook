# Deploying the Daybook demo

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
NEXT_PUBLIC_DEMO_MODE=1
```

- `SITE_URL` must be exactly the public address, or sign-in fails.
- Other settings take effect after `pm2 restart daybook`. `NEXT_PUBLIC_*` values are baked in at
  build time: change one, then `FORCE=1 bash ~/daybook/deploy/deploy.sh` to rebuild.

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

## Updating

```bash
bash ~/daybook/deploy/deploy.sh             # deploy the latest main
bash ~/daybook/deploy/deploy.sh rollback    # go back to the release before the live one
```

Never build inside the live folder (`git pull && npm run build` in `~/daybook`): the build
replaces `.next` under the running app, which then serves pages whose scripts fail to load. If the
build fails or the restart never happens, the site stays blank until someone notices.

What `deploy.sh` does instead:

1. Clones `main` into a new folder in `~/daybook-releases/` and links the server settings into it.
2. Runs `npm ci` and `npm run build` there. **The live site keeps running.** If the build fails,
   the folder is deleted and nothing else changes.
3. Starts the new build on port **3199** and loads `/`, `/book`, `/admin/login` and every script
   and stylesheet the home page links. Any failure stops here, again without touching the site.
4. Points `~/daybook` at the new folder and restarts PM2 (a second or two of downtime, as before).
5. Checks the live app on 3100 the same way. If it doesn't pass, it switches back to the previous
   release on its own and deletes the new one.
6. Keeps the newest 3 releases (each about 650 MB, mostly its own `node_modules`: keep ~2 GB free)
   and never deletes the live one or the one before it.

Deploying the commit that's already live does nothing; `FORCE=1` rebuilds it anyway. Only one
deploy runs at a time; if one was killed halfway, remove `~/daybook-releases/.deploying`.

**First run on a server set up the old way** (`~/daybook` is a plain checkout): get the script
with `cd ~/daybook && git pull` (this doesn't touch the running app), then run
`bash ~/daybook/deploy/deploy.sh`. It moves the old checkout to
`~/daybook-releases/00000000-000000-first`, links `~/daybook` to it, copies its
`.env.production.local` to `~/daybook-shared/`, and then deploys as usual.

New migrations: `npm run db:migrate` from your laptop (same `DATABASE_URL`).

## Check it works

- `https://daybook.cembers.in` shows the site with the demo strip.
- Sign in at `/admin/login` with your admin login; the calendar shows today's demo bookings.
- Book with the test UPI ID `success@razorpay`; the booking appears in the admin bell.
- `pm2 logs daybook` shows no errors.

## Later, for a real salon

Use a separate database user for the app that can read and write rows but not change tables, plus
nightly backups of the database, `~/daybook-data/uploads` and `~/daybook-shared`.

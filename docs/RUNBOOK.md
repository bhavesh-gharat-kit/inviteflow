# InviteFlow — deployment runbook

Everything needed to get this running, keep it running, and get it back after it
breaks. Read [DELIVERABILITY.md](DELIVERABILITY.md) **before** the first real
send — this file gets the software up; that one keeps the mail out of spam.

There are two supported shapes, and they are not equal:

| | VPS + worker | Vercel + cron |
|---|---|---|
| Sending throughput | real | capped by cron granularity |
| Needs | a small Linux box, Docker or Node + systemd | a Vercel **Pro** plan, or an external pinger |
| Recommended for | **production** | demo / staging |

The reason is in §4 of [PLAN.md](PLAN.md): the queue lives in MySQL and both
runners call the same `dispatchChunk()`, so the only difference is who calls it
and how often. On a VPS a long-lived loop calls it continuously. On Vercel a
cron job calls it once a minute at best — and on the Hobby plan, once a *day*.

---

## 1. Environment variables

Copy `.env.example` to `.env` and fill it in. Anything marked **(Settings)** can
also be edited in the admin UI afterwards, which takes precedence over the env
var — that is what lets SMTP credentials and send throttles change without a
redeploy.

### Required, no useful default

| Variable | What it is |
|---|---|
| `DATABASE_URL` | `mysql://user:pass@host:3306/inviteflow`. Under Docker Compose this is built from the `MYSQL_*` variables and overridden — see §2. |
| `NEXTAUTH_URL` | The **public** base URL. Every tracking, unsubscribe and RSVP link in an outgoing email is built from it. Wrong here means every link in every email is wrong. |
| `NEXTAUTH_SECRET` | `openssl rand -base64 32`. Session signing. |
| `TOKEN_SECRET` | `openssl rand -base64 32`. Signs the Message-ID that bounce correlation depends on (§5). Changing it orphans the bounces of mail already in flight. |
| `CRON_SECRET` | `openssl rand -base64 32`. Required by every `/api/cron/*` route; they refuse to run at all without it rather than falling open. |

### Sending (Settings)

`SMTP_HOST` `SMTP_PORT` `SMTP_SECURE` `SMTP_USER` `SMTP_PASSWORD`
`MAIL_FROM_NAME` `MAIL_FROM_EMAIL` `MAIL_REPLY_TO`

`SEND_TEST_MODE` ships **on**. While it is on, campaigns deliver only to
`SEND_TEST_EMAILS` and never to the real audience. Turn it off deliberately,
once, when you mean it.

Throttle: `SEND_DELAY_MS` `SEND_BATCH_SIZE` `SEND_MAX_PER_HOUR`
`SEND_MAX_PER_DAY` `SEND_QUIET_HOURS` `SEND_PER_DOMAIN_PER_MINUTE`
`SEND_MAX_ATTEMPTS` `TZ`.

> The shipped caps (300/hour, 2000/day) are deliberately conservative
> placeholders. **Ask the mail host its real limits before raising them.**
> Exceeding a shared-hosting cap gets the account throttled or suspended
> mid-campaign.

### Bounce handling (Settings)

`BOUNCE_POLL_ENABLED` `IMAP_HOST` `IMAP_PORT` `IMAP_SECURE` `IMAP_USER`
`IMAP_PASSWORD` `IMAP_MAILBOX` `IMAP_PROCESSED_FOLDER`
`BOUNCE_SOFT_THRESHOLD` `BOUNCE_SOFT_WINDOW_DAYS` `BOUNCE_MAX_PER_RUN`

Normally the same account the mail is sent from: the envelope sender of every
campaign message is the SMTP user, so the reports come back to that mailbox.

`BOUNCE_POLL_ENABLED` ships **off**. Nothing reads a mailbox until it is asked
to.

### Storage

`STORAGE_PROVIDER=local | s3 | mediahost`, plus that provider's keys.

**`local` does not work on Vercel** — there is no persistent disk, so campaign
attachments and uploaded rosters vanish between invocations. Use `s3` or
`mediahost` there. Under Docker Compose, `local` works and writes to the
`uploads` volume.

---

## 2. Docker Compose (the quickest correct deployment)

```bash
cp .env.example .env
# Fill in: NEXTAUTH_URL, the four secrets, the SMTP block, and the MYSQL_* block.
docker compose up -d --build
docker compose logs -f worker
```

That brings up four containers in a fixed order:

```
db  ──(healthy)──▶  migrate  ──(exited 0)──▶  web
                                           └▶  worker
```

`migrate` is a one-shot that runs `prisma migrate deploy` and exits. `web` and
`worker` both wait for it to exit **successfully**, so neither ever runs against
a schema it was not built for. A failed migration leaves the stack down, which
is the right outcome.

The web app is on `http://localhost:${WEB_PORT:-3100}`. Put a reverse proxy with
TLS in front of it before anything real; `NEXTAUTH_URL` must be the public
HTTPS URL, not the container's port.

### Things worth knowing about this compose file

- **`MYSQL_ROOT_PASSWORD` / `MYSQL_PASSWORD` are read only on the database's
  first boot**, when the `db-data` volume is created. Changing them in `.env`
  later does nothing. To rotate, do it in SQL:
  ```bash
  docker compose exec db mariadb -uroot -p -e \
    "ALTER USER 'inviteflow'@'%' IDENTIFIED BY 'new-password'; FLUSH PRIVILEGES;"
  # then update MYSQL_PASSWORD in .env and: docker compose up -d
  ```
- **The database port is not published.** It is reachable only from the other
  containers. Uncomment the `ports:` block in `docker-compose.yml` to attach a
  local client.
- **`restart: unless-stopped` on the worker** is the supervision. It comes back
  after a crash, an OOM kill or a host reboot. This is safe because the queue is
  claim-based: a dead worker's `CLAIMED` rows return to `PENDING` after the
  ten-minute stale-claim window.
- **`stop_grace_period: 40s` on the worker** matters. `docker compose stop` sends
  SIGTERM, which makes the worker finish the message it is sending, record it,
  release every other claim, and exit. Cutting that short with a short grace
  period means waiting out the stale-claim window on the next start instead.
- **One worker.** A second one is *safe* — the claim is atomic, and phase 4
  verified four racing runners sending 200 messages exactly once — but both
  share one hourly cap, so two workers do not send faster. Scale the throttle,
  not the worker.
- **`web` has one replica and a local uploads volume.** More than one web
  replica needs `STORAGE_PROVIDER=s3` (a local volume is per-container) and
  `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` set to the same value everywhere, or
  Server Actions fail across instances.

### Useful commands

```bash
docker compose ps
docker compose logs -f worker              # sending, follow-ups, bounce polling
docker compose logs -f web
docker compose run --rm migrate            # re-run migrations by hand
docker compose exec db mariadb -uroot -p inviteflow
docker compose restart worker              # picks up a changed .env
docker compose down                        # stop, keep the data
docker compose down -v                     # stop AND DESTROY the database
```

`docker compose down -v` deletes the `db-data` volume. There is no undo.

---

## 3. VPS without Docker

```bash
npm ci
npx prisma generate
npm run db:deploy          # prisma migrate deploy
npm run build
npm run start              # or behind a reverse proxy
```

The worker is a separate long-lived process. Under systemd:

```ini
# /etc/systemd/system/inviteflow-worker.service
[Unit]
Description=InviteFlow sending worker
After=network-online.target mariadb.service

[Service]
Type=simple
User=inviteflow
WorkingDirectory=/srv/inviteflow
EnvironmentFile=/srv/inviteflow/.env
ExecStart=/usr/bin/npm run worker
Restart=always
RestartSec=5
# SIGTERM makes the worker finish the current message and release the rest of
# its claim. Give it room to do that.
KillSignal=SIGTERM
TimeoutStopSec=45

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now inviteflow-worker
journalctl -u inviteflow-worker -f
```

Or with pm2: `pm2 start npm --name inviteflow-worker -- run worker`.

---

## 4. Vercel

### The cron problem, with the current limits

Verified against
[Vercel's cron usage and pricing docs](https://vercel.com/docs/cron-jobs/usage-and-pricing)
(page last updated 2026-07-15):

| Plan | Cron jobs per project | Minimum interval | Scheduling precision |
|---|---|---|---|
| Hobby | 100 | **once per day** | per-hour (±59 min) |
| Pro | 100 | once per minute | per-minute |
| Enterprise | 100 | once per minute | per-minute |

Two consequences:

1. **On Hobby, bulk sending through Vercel Cron does not work.** One invocation
   sends a bounded chunk — about 50 seconds of sending, which at the default
   10-second delay is five messages. Once a day. A 10,000-recipient campaign
   would take five years.
2. **`vercel.json` as committed will fail to deploy on a Hobby account.** The
   schedules in it are per-minute, and Vercel rejects those at deploy time:
   *"Hobby accounts are limited to daily cron jobs. This cron expression would
   run more than once per day."* That failure is deliberate — it is better than
   a deployment that silently sends five emails a day.

So, on Vercel, pick one:

- **Pro**, and keep `vercel.json` as it is; or
- **An external pinger** on any plan — cron-job.org, UptimeRobot, or a crontab
  on any machine you already have. Delete `vercel.json` (or cut it down to
  daily schedules) and drive the endpoints over HTTP:

  ```bash
  * * * * *   curl -fsS -X POST https://inviteflow.example.com/api/cron/dispatch  -H "x-cron-secret: $CRON_SECRET" >/dev/null
  */5 * * * * curl -fsS -X POST https://inviteflow.example.com/api/cron/sequences -H "x-cron-secret: $CRON_SECRET" >/dev/null
  */10 * * * * curl -fsS -X POST https://inviteflow.example.com/api/cron/bounces  -H "x-cron-secret: $CRON_SECRET" >/dev/null
  # Only if WhatsApp is in use.
  * * * * *   curl -fsS -X POST https://inviteflow.example.com/api/cron/wa-dispatch -H "x-cron-secret: $CRON_SECRET" >/dev/null
  ```

  All of them accept `GET` as well, because most hosted pingers only issue GETs.
  Vercel Cron sends `Authorization: Bearer $CRON_SECRET`, which the same check
  accepts.

If you are already running a machine capable of a per-minute crontab, run the
worker on it instead and skip the serverless path entirely.

### Other Vercel notes

- **`STORAGE_PROVIDER=local` will not work.** No persistent disk. Use `s3` or
  `mediahost`.
- **`maxDuration = 60`** on each cron route is the Pro function ceiling; the
  dispatch budget is 50s, leaving headroom to return its summary rather than be
  killed mid-send. A killed invocation is survivable — its claims go stale and
  are reclaimed — but it loses the summary.
- **Set every env var in the Vercel project**, including `TOKEN_SECRET` and
  `CRON_SECRET`. A missing `CRON_SECRET` makes every cron route answer `503`.
- **Migrations do not run themselves.** Run `npx prisma migrate deploy` against
  the production database from your machine or CI before promoting a deployment
  whose schema has changed.

---

## 5. First run

### Create the first admin

```bash
npm run db:seed                     # or: docker compose exec web node ...
```

The seed creates one admin **only if no user exists** and writes a one-time
password to `.admin-credentials.txt` (gitignored) rather than printing it to a
log. Sign in, change the password at the forced prompt, then delete the file.

Under Docker, the seed needs the dev dependencies, so run it through the worker
image, which has them:

```bash
docker compose run --rm --entrypoint "" worker npx tsx prisma/seed.ts
docker compose run --rm --entrypoint "" worker cat .admin-credentials.txt
```

Further accounts: the Users screen, or

```bash
npm run user:create -- --email a@b.com --name "A B" --role MANAGER
```

Locked out, or the only admin forgot their password:

```bash
npm run user:reset-password -- --email a@b.com
```

It sets a temporary password (appended to `.admin-credentials.txt`), forces a
change at next sign-in, clears any lockout and reactivates the account.

### Then, in order

**Quickest path:** sign in, set your password, then open **Connect your email**
(`/setup`, linked from Home). It asks four questions, saves the mail settings
and sends a test email to the signed-in admin. Practice mode stays on until you
switch it off in Settings. The numbered list below is the same thing done by
hand, plus the extras (bounce polling, deliverability) that guided setup does
not touch.

1. **Settings → SMTP** — host, user, password, From name and address. The From
   address should be at the domain whose SPF and DKIM you control.
2. **Settings → Sending** — leave **test mode on**. Add your own address to the
   test addresses.
3. **Settings → Bounce handling** — the IMAP block. Leave polling **off** until
   the credentials are confirmed.
4. **Send a test campaign to yourself.** Check it arrives, the links work, the
   unsubscribe page works, and the plain-text part is there.
5. Work through [DELIVERABILITY.md](DELIVERABILITY.md). Do not skip it.
6. **Then** turn test mode off, and start on the warm-up schedule.

### Confirm the bounce poller

```bash
# VPS
docker compose logs -f worker | grep bounce
# Serverless
curl -X POST https://host/api/cron/bounces -H "x-cron-secret: $CRON_SECRET"
```

`/reports` shows the poller's own state at the top of the page: which mailbox it
read, when, and the error if the last attempt failed. **A zero bounce count
means nothing until that banner is green** — it could equally mean nothing
bounced, nothing has been read, or no poller exists, and the banner says which.

---

## 6. Backups

The database is the entire product: contacts, campaigns, the send history, RSVP
responses, the suppression list. The uploads volume holds campaign attachments
and uploaded rosters. Nothing else needs backing up.

### Nightly dump

```bash
#!/bin/sh
# /etc/cron.daily/inviteflow-backup
set -eu
DIR=/var/backups/inviteflow
mkdir -p "$DIR"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)

# --single-transaction keeps InnoDB consistent without locking the tables, so
# the worker can keep sending during the dump.
docker compose -f /srv/inviteflow/docker-compose.yml exec -T db \
  mariadb-dump --single-transaction --quick --routines \
    -u root -p"$MYSQL_ROOT_PASSWORD" inviteflow \
  | gzip > "$DIR/inviteflow-$STAMP.sql.gz"

docker run --rm -v inviteflow_uploads:/data:ro -v "$DIR":/out alpine \
  tar czf "/out/uploads-$STAMP.tar.gz" -C /data .

find "$DIR" -name '*.gz' -mtime +30 -delete
```

Keep a copy **off the machine**. A backup on the same disk as the database is
not a backup.

### Restore

```bash
gunzip -c inviteflow-20261027T......Z.sql.gz \
  | docker compose exec -T db mariadb -u root -p"$MYSQL_ROOT_PASSWORD" inviteflow
docker compose run --rm migrate      # bring the schema forward if the dump is older than the code
docker compose restart web worker
```

Restoring a dump taken while a campaign was mid-flight brings back `CLAIMED`
rows whose runner no longer exists. That is fine and needs no intervention: the
dispatcher reclaims anything `CLAIMED` for more than ten minutes.

**One thing to think about before restoring:** a dump older than the last send
has an older suppression list. Addresses that unsubscribed or hard-bounced since
become mailable again. Check `/suppression` and `/reports` after any restore
that crosses a campaign, and re-run the bounce poller — bounce rows are
deduplicated by fingerprint, so re-reading the mailbox is safe and re-applies
what it finds.

### What is *not* in a database backup

The `.env` file. Back the secrets up somewhere else — losing `NEXTAUTH_SECRET`
logs everyone out, and losing `TOKEN_SECRET` permanently breaks bounce
correlation for mail already sent (those Message-IDs can no longer be verified).

---

## 7. When something is wrong

| Symptom | Where to look |
|---|---|
| Nothing is sending | Is the worker running? `docker compose ps`. Is the campaign `SENDING`? Is it quiet hours? Is the hourly cap reached? `/campaigns/<id>` shows the live stop reason. |
| Everything is `SKIPPED` | The addresses are suppressed. `/suppression`. |
| Mail goes only to one address | Test mode is on. Settings → Sending. |
| Links in emails point at localhost | `NEXTAUTH_URL` / Settings → Public base URL is wrong. Fix it; already-sent mail stays broken. |
| Cron returns 503 | `CRON_SECRET` is not set on the deployment. |
| Cron returns 401 | The secret does not match. |
| Bounce count is 0 | Check the banner on `/reports`. Off, never run, or failing? |
| `/reports` bounce poll error | The text is the IMAP error verbatim. Usually wrong credentials, or a host that wants STARTTLS on 143 rather than TLS on 993. |
| Worker restarting in a loop | `docker compose logs worker`. Most often a bad `DATABASE_URL` or an unapplied migration. |
| A campaign is stuck with rows `CLAIMED` | Wait ten minutes; the reclaim handles it. If it persists, the worker is alive but wedged — restart it. |

### Health signals worth alerting on

There is no dedicated health endpoint for the worker, because a worker with an
empty queue is idle rather than unhealthy. Watch these instead:

```sql
-- queue not moving: PENDING rows whose retry time passed long ago
SELECT COUNT(*) FROM messages
 WHERE status = 'PENDING' AND next_attempt_at < UTC_TIMESTAMP() - INTERVAL 30 MINUTE;

-- claims not being released: a worker died and the reclaim has not caught up
SELECT COUNT(*) FROM messages
 WHERE status = 'CLAIMED' AND claimed_at < UTC_TIMESTAMP() - INTERVAL 30 MINUTE;

-- the bounce poller stopped, or is failing
SELECT mailbox, last_polled_at, last_error FROM mailbox_cursors;

-- a hard-bounce rate climbing is the early warning that matters most
SELECT DATE(received_at) d, type, COUNT(*) FROM bounces
 WHERE received_at > UTC_TIMESTAMP() - INTERVAL 14 DAY
 GROUP BY d, type ORDER BY d DESC;
```

A hard-bounce rate above 2% of sends is where mailbox providers start
throttling. `/reports` flags it; see [DELIVERABILITY.md](DELIVERABILITY.md).

---

## 8. WhatsApp (phase 9)

WhatsApp is **off** until `waEnabled` is turned on, and until then the runners
skip the WhatsApp queue entirely and campaigns can be drafted but not launched.
Nothing below is needed to run the email side.

Two things make this different from the SMTP setup and both bite:

- **Every message is billed and arrives on a real handset.** There is no
  equivalent of "it went to spam, no harm done". Test mode is on by default;
  leave it on until a real send to your own number has worked.
- **Delivery is asynchronous.** The API answers "accepted" with a `wamid`.
  Delivered, read and failed arrive later over a webhook — which means *without
  the webhook subscribed, every campaign shows 0% delivered forever*, however
  well it actually went.

### 8.1 Credentials

At [developers.facebook.com](https://developers.facebook.com) → your app:

| Setting | Where it comes from |
|---|---|
| `waPhoneNumberId` | WhatsApp → API Setup → **Phone number ID** (not the phone number) |
| `waBusinessAccountId` | WhatsApp → API Setup → **WhatsApp Business Account ID** |
| `waAccessToken` | A **system user** token (Business Settings → System Users → Generate token) with `whatsapp_business_messaging` and `whatsapp_business_management` |
| `waAppSecret` | Settings → Basic → **App secret** |
| `waWebhookVerifyToken` | Any string you invent — it goes in both places in §8.2 |

**Do not ship the 24-hour token** from the API Setup page. It is for a first
test only; when it expires every send fails with Meta code 190, the dispatcher
treats that as fatal and stops the chunk, and the campaign sits at PAUSED-looking
progress with `whatsapp dispatch api-error` in the worker log.

Paste them into **Settings → WhatsApp Cloud API** (preferred — the token and app
secret are stored masked and never sent back to the browser) or set the `WA_*`
env vars from `.env.example`. The database wins over the environment.

Then press **Check connection**. It reads the sending number's own record, sends
nothing, costs nothing, and proves the token, the phone number ID and the API
version work together. It also shows the two figures that decide what a campaign
can do:

- **Quality rating** — green / yellow / red. Red gets the messaging tier cut and,
  left alone, the number restricted.
- **Messaging tier** — Meta's ceiling on *unique recipients per rolling 24 hours*
  (1K / 10K / 100K / unlimited). **Set `waMaxPerDay` below it.** Meta enforces
  its own ceiling and rejects the overflow; queueing past the tier produces
  failures, not a wait.

### 8.2 Subscribe the webhook

Without this, status receipts and STOP replies never arrive.

1. The callback URL is `https://<your-host>/api/webhooks/whatsapp`. It must be
   publicly reachable over **https** with a valid certificate — Meta will not
   call a self-signed host or a localhost tunnel it cannot verify. For local
   work use an `ngrok`/`cloudflared` https URL.
2. In the app: WhatsApp → Configuration → Webhook → **Edit**. Paste the callback
   URL and, as the verify token, **exactly** the string in
   `waWebhookVerifyToken`. Meta immediately issues a `GET` with
   `hub.challenge`; a mismatch shows as "The callback URL or verify token
   couldn't be validated".
3. Subscribe to the **`messages`** field. That single field carries both the
   status receipts (sent / delivered / read / failed) and inbound replies, which
   is what STOP handling needs.
4. Confirm: send one message (§8.4) and watch the campaign screen reach
   *delivered*. If it stays at *accepted*, the webhook is not arriving.

A callback with a bad or missing `X-Hub-Signature-256` is **refused**, and with
no `waAppSecret` configured the endpoint answers `503` rather than accepting
unsigned calls — the webhook moves campaign state, so it is not an open write
surface. If Meta's dashboard reports delivery failures to the callback, check
the app secret first.

### 8.3 Templates

A marketing message must use a template Meta has approved. Two routes:

```
Templates already created in Meta's dashboard
  → /whatsapp/templates → Sync with Meta
Templates written here
  → /whatsapp/templates/new → Submit to Meta for approval → Sync to see the verdict
```

Either way, **set the parameter mapping** — what fills `{{1}}`, `{{2}}` — on the
template's own screen. That mapping is the only part of a template this app owns;
a sync never overwrites it. Give every expression a fallback
(`contact.name | there`): WhatsApp rejects an empty parameter outright, so a
blank field is not a worse message, it is a message that does not send.

Sync again after any change at Meta. Approval, pausing and disabling all happen
there and this app finds out only by asking.

### 8.4 First send

1. **Settings → WhatsApp → Send one real message**, to your own number, using
   `hello_world` (it exists on every new account and takes no parameters — sync
   once so this app knows it). This is a real, billed message.
2. Leave `waTestMode` **on** and set `waTestNumbers` to your own number, then run
   a two-contact campaign end to end. Every message goes to the test number; the
   real audience is untouched.
3. Check the campaign screen reaches *delivered*, and *read* once you open it.
4. Reply **STOP** from that handset and confirm the number appears at
   `/whatsapp/opt-outs` within a few seconds. This is the test worth doing: it
   proves the webhook, the inbound branch and the opt-out write all work.
5. **Then** turn test mode off.

### 8.5 Running it

The same worker handles both channels — no second process. Its WhatsApp pass is
capped by `WA_CHUNK_MS` (default 30s) so the email queue is not starved, and the
two channels' wake times are taken as a minimum so neither starves the other.

```bash
# VPS
pm2 logs inviteflow-worker | grep -i whatsapp
docker compose logs -f worker | grep -i wa
# Serverless (vercel.json includes the schedule; see §4)
curl -X POST https://host/api/cron/wa-dispatch -H "x-cron-secret: $CRON_SECRET"
```

The dispatcher's stop reason is in every log line and is the first thing to read:
`disabled`, `no-active-campaigns`, `queue-empty`, `quiet-hours`, `hourly-cap`,
`daily-cap`, `budget-exhausted`, `chunk-complete`, `aborted`, `api-error`. Only
the last is a problem; the caps and quiet hours resume on their own and nothing
is lost.

### 8.6 When something is wrong

| Symptom | Cause |
|---|---|
| Every send fails, code **190** | Token expired. It was the 24-hour token (§8.1). Replace it with a system user token. |
| Every send fails, code **132001** | The template does not exist *in that language*. A template is identified by name **and** language; sync and check. |
| Messages fail, code **132000** | A parameter was empty, or the count does not match the template. The campaign preview quantifies this per field before launch. |
| Rows marked `FAILED`, code **131026** | Not a WhatsApp user. An `UNDELIVERABLE` opt-out is created automatically so it is not retried. |
| Rows marked `SKIPPED`, code **131049** or **471** | Meta is limiting marketing messages to that person. Not a data problem; not a failure. |
| Stuck at *accepted*, 0% delivered | The webhook is not arriving. §8.2. |
| `wa-dispatch` says `daily-cap` well under the tier | `waMaxPerDay` is this app's cap, separate from Meta's tier. Raise it — but keep it under the tier. |
| Nothing sends, log says `disabled` | `waEnabled` is off. |
| Quality rating falling | Reduce volume, check that the audience genuinely opted in, and look at `/whatsapp/opt-outs` — a rising STOP count is the warning that precedes a restriction. |

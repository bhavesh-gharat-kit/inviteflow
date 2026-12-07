# InviteFlow

Bulk email campaigns and event invitations — hackathon invites to colleges, cricket
tournament invites to teams, webinar announcements, or a plain email blast.

Full design: [docs/PLAN.md](docs/PLAN.md). **Phases 0–8 are complete** (see below).
Deploying it: [docs/RUNBOOK.md](docs/RUNBOOK.md). Before the first real send:
[docs/DELIVERABILITY.md](docs/DELIVERABILITY.md).
Per-phase build prompts: [docs/PHASE-PROMPTS.md](docs/PHASE-PROMPTS.md).

This is a separate product from the Python outreach pipeline in
`/media/bhavesh/Shared/7_workstation/marketing` — that keeps handling the 7 cold-outreach
sectors and is not affected by anything here.

---

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind v4 · NextAuth v4 (credentials)
· Prisma 6 · MySQL/MariaDB · nodemailer (SMTP)

Deliberately mirrors `reliableverify` so conventions carry across: `(roles)`-style route
groups, a DB-backed `Settings` layer, and the pluggable `local | s3 | mediahost` upload
utility ported verbatim.

---

## Getting started

```bash
npm install
cp .env.example .env     # fill in DATABASE_URL + secrets
npm run db:migrate
npm run db:seed          # creates the first admin
npm run dev              # http://localhost:3100
```

The seed writes a one-time password to `.admin-credentials.txt` (gitignored) instead of
printing it. Sign in, change the password when prompted, then delete that file.

> Dev runs on **port 3100**, because 3000 on this machine belongs to the Batchly dev
> server.

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server on :3100 |
| `npm run build` / `start` | Production build / serve |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (Node's built-in runner; the template renderer's XSS/fallback suite) |
| `npm run db:migrate` | Create + apply a migration (dev) |
| `npm run db:deploy` | Apply migrations (production) |
| `npm run db:studio` | Prisma Studio |
| `npm run db:seed` | Create the first admin, if none exists |
| `npm run user:create -- --email a@b.com --name "A B" --role MANAGER` | Create an account from the CLI |
| `npm run user:reset-password -- --email a@b.com` | Reset a password (and clear a lockout) when nobody can sign in |
| `npm run worker` | The sending runner (VPS). Long-running loop over `dispatchChunk()`, the follow-up evaluator and the IMAP bounce poller; SIGTERM finishes the current message and releases the rest of its claim |
| `docker compose up -d --build` | The whole stack: Next.js, MariaDB, migrations and the worker. See [docs/RUNBOOK.md](docs/RUNBOOK.md) |

---

## What phase 0 built

- **Sign-in** — email + password (bcrypt), account lockout after repeated failures,
  identical response for a wrong password and an unknown email (no user enumeration).
- **Roles** — `ADMIN` / `MANAGER` / `VIEWER`, with the permission matrix in
  [src/lib/rbac.ts](src/lib/rbac.ts). Enforced in `src/proxy.ts` for pages **and** in every
  API route via `requirePermission()`. A UI-only check is not a check.
- **Forced password change** — admin-created accounts are pinned to `/change-password`
  until they set their own password.
- **Settings layer** — [src/lib/settings.ts](src/lib/settings.ts). Every key is declared
  once in `SETTING_SPECS`; values resolve **DB → env → safe default**, so SMTP credentials
  and send throttles become editable in the UI without a redeploy.
- **Pluggable storage** — [src/utils/upload](src/utils/upload), switched with one env var.
- **Audit log** — sign-ins, failures, lockouts, password changes, account creation.

## What phase 1 built

- **Users** (`/users`, admin only) — search, role/status filters, pagination; create an
  account (a temporary password is emailed), edit name/role, deactivate/reactivate, unlock,
  reset password, delete. An admin cannot deactivate, demote or delete themselves, and the
  last remaining admin cannot be removed — enforced server-side in `src/lib/users.ts`.
- **Settings** (`/settings`, admin only) — rendered entirely from `SETTING_SPECS`, so a new
  setting needs no UI change. Secrets are never sent to the client; "Send test email" under
  SMTP proves the credentials. Changes apply immediately, no restart.
- **Audit log** (`/audit-logs`, admin only) — filter by action, user and date range.
- **Mailer** — [src/lib/sending/smtp.ts](src/lib/sending/smtp.ts), built from the Settings
  layer; transport creation is separate from message building so phase 4 can reuse it.

## What phase 2 built

The audience side. Nothing here sends email.

- **Contacts** (`/contacts`) — search plus filters (state, city, type, source, list, has/no
  email, status), paginated; detail page with custom fields, list memberships and
  suppression state; create / edit / delete by hand. A contact may have no email (phone- or
  website-only prospects) — those are deduplicated on a hash of their details instead.
- **Lists** (`/lists`) — CRUD with live member counts, add/remove contacts (search, or "add
  all contacts matching the current filter"), duplicate, export.
- **Import** (`/import`) — upload CSV/XLSX → column mapping (unmapped columns go to
  `customFields`; mapping remembered per header shape) → **dry-run preview** with counts of
  new / duplicate-in-file / already-exists / invalid / suppressed and the first 20 rows as
  they would be stored → commit under an `ImportBatch`, optionally into a list → **undo**,
  which deletes exactly what that batch created. Streams the file and writes in chunks.
- **Suppression** (`/suppression`) — add (one or a pasted list), remove, reason + timestamp.
  Imports never resurrect a suppressed address; phase 4's sender must check it too
  ([src/lib/sending/suppression.ts](src/lib/sending/suppression.ts)).
- **Export** — CSV of a list or of any filtered contacts view
  (`/api/contacts/export?…`), streamed, spreadsheet-formula-safe.

Measured numbers and the decisions behind this phase are in
[docs/PLAN.md §9c](docs/PLAN.md) — including one thing to read before deploying: the local
upload provider serves stored import files from `public/`.

## What phase 3 built

- **Templates** (`/templates`) — list, create, edit, duplicate, delete. One template = subject +
  HTML body + plain-text body (both bodies required; every email is multipart/alternative). A
  bilingual email is **one** template holding English and Hindi blocks.
- **Editor** — merge-tag palette that inserts at the cursor, a "tags used" list that flags
  unknown tags and missing fallbacks, live preview rendered against a real contact you pick,
  and **Send test to me** (mails only your own address via the saved SMTP settings).
- **Renderer** ([src/lib/templates/render.ts](src/lib/templates/render.ts)) — hand-written,
  HTML-escapes by default, `{{tag|fallback}}`, `{{{raw}}}` opt-out, unknown tags render empty
  with a warning. Rendering happens at **send time**, never as pre-generated files.
  Rules and verification: [docs/PLAN.md §9d](docs/PLAN.md).

## What phase 4 built

The sending engine. This is the phase the architecture exists for.

- **Campaigns** (`/campaigns`) — create (name, template, one or more lists, attachments,
  from/reply-to, send now or schedule), edit while a draft, duplicate-free launch, delete.
  Live progress on the list: sent / failed / skipped / remaining per campaign, computed from
  the queue rows rather than a counter column.
- **The preview screen** (`/campaigns/[id]/preview`) — the only route to a send. Final
  recipient count, every contact that was dropped and why (suppressed / already queued / no
  address / invalid / archived) with examples, one **fully rendered sample** against a real
  recipient in send mode, the throttle that will be used, and an estimated completion time
  that honours the delay, the hourly and daily caps *and* quiet hours. Problems that make a
  send wrong are blockers; tags that have no value until phases 5–6 are warnings you accept
  by confirming.
- **The confirmation modal** — the recipient **count** has to be typed in full. Successor to
  the Python pipeline's `Type "SEND" to proceed`, and re-checked server-side against a
  freshly resolved audience, so a stale preview cannot authorise a send.
- **Live campaign view** — progress bar, sent/failed/remaining, current rate, the rate-limit
  ledger, the recent failure list, and working **Pause / Resume / Cancel**. Resume continues
  exactly where it stopped; nothing is re-sent, because every `Message` row carries its own
  state.
- **The queue** — `Message` is unique on `(campaignId, contactId)`. That one constraint is
  the backbone of never sending twice.
- **[`src/lib/sending/dispatcher.ts`](src/lib/sending/dispatcher.ts)** — `dispatchChunk()`.
  Reclaims stale claims, activates due schedules, checks the rate budget, claims a batch with
  one atomic `UPDATE`, opens **one** SMTP connection (reconnecting every `sendBatchSize`),
  re-checks suppression and renders per contact immediately before each send, records
  `SENT`/`FAILED`/`SKIPPED`, increments `SendCounter`, retries temporary SMTP errors with
  exponential backoff, and stops cleanly when its time budget runs out — leaving the rest
  `PENDING`.
- **Two runners, no second implementation** — [`scripts/worker.ts`](scripts/worker.ts)
  (`npm run worker`, for a VPS) and
  [`/api/cron/dispatch`](src/app/api/cron/dispatch/route.ts) (`budgetMs ≈ 50 s`,
  `maxDuration = 60`, `CRON_SECRET` header, JSON summary).
- **Test mode** — when `sendTestMode` is on, a campaign delivers only to `sendTestEmails`.
  The real audience is never touched; each message records the intended recipient and where
  it actually went.
- **Attachments** — pulled from storage via `src/utils/upload` and attached to every email in
  the campaign (the proposal-PDF case).

Measured results — crash recovery, concurrent runners, pause/resume, the hourly cap, the
cron endpoint's auth, mid-campaign unsubscribes and retry backoff, each checked against a
local SMTP server's own log — are in [docs/PLAN.md §9e](docs/PLAN.md), along with the
decisions and the known limits. One of those is worth repeating: raw SQL in this codebase
must use `UTC_TIMESTAMP()`, never `NOW()`, because Prisma stores UTC while MySQL's `NOW()`
answers in the session time zone.

## What phase 5 built

Tracking and unsubscribe, over plain SMTP — no provider webhooks.

- **Click tracking** — at send time every absolute `http(s)` link in the HTML body is
  rewritten to `/api/t/c/<token>/<slug>`. `mailto:`, `tel:`, `#anchors` and the unsubscribe
  link are left alone. The route redirects **only** to a URL stored in `TrackedLink`; it never
  reads a destination from the request, so it cannot be used as an open redirect.
- **Open tracking** — a 1×1 GIF at `/api/t/o/<token>`. Answers fast and never errors into an
  email client. Treat it as approximate (see below).
- **Unsubscribe** — `/u/<token>`, no login, one click: opening the link unsubscribes and
  shows a plain confirmation (address masked), with **Resubscribe** for a mistaken click.
  Every campaign email also carries `List-Unsubscribe` and
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, pointing at an unauthenticated
  `POST` endpoint (`/api/t/u/<token>`) — what Gmail and Yahoo's bulk-sender rules expect.
- **Tokens** are 192 random bits, not derived from the address or an id, and no URL contains
  the recipient's address. An unknown or malformed token is a clean `404`.
- **Campaign stats** — on the campaign page: unique clickers, unsubscribes, opens, and a
  per-link breakdown. **Opens are labelled approximate** — Apple Mail Privacy Protection
  inflates them and image blocking deflates them; clicks are the signal to act on.

Two things to know before relying on it:

- Set **Settings → Public base URL** to the real public URL before a real send. Every
  tracking and unsubscribe link is built from it; the campaign preview warns when it is
  `localhost`.
- In **test mode**, mail goes to the test addresses but its links belong to the real
  recipients — so clicking *Unsubscribe* in a test email unsubscribes that real contact.

Verification (against what an SMTP sink actually received) and the decisions are in
[docs/PLAN.md §9f](docs/PLAN.md), including what was *not* tested: no real mailbox
(Gmail / Apple Mail / Outlook) was involved.

## What phase 6 built

Events and tokenized RSVP — the part that turns a mailer into an invitation platform.

- **Events** — name, type (hackathon / tournament / webinar / seminar / other), description,
  start and end, venue, city, **capacity**, registration deadline and a banner image.
- **A response form defined as data.** `Event.formSchema` lists the fields an invitee fills
  in — team name, participant count, free text, a choose-one, a file upload. The builder is
  deliberately plain; the schema is what matters, because the public page renders from it
  *and* the server validates against it, so the two cannot drift.
- **Attach an event to a campaign** and `{{rsvp_url}}` resolves per recipient to
  `/rsvp/<token>`, one unique `Invitation` per contact, created at send time and reused on a
  retry. `{{event.name}}`, `{{event.startsAt}}` and `{{event.venue}}` get their values at the
  same moment. A template that uses those tags with **no** event attached is now a launch
  blocker, not a warning.
- **The public page — no login.** Prefilled with the invitee's organisation, Accept or
  Decline, the form rendered from the schema, an optional roster upload, and the answer
  changeable until the deadline. On submit: a confirmation email with an **`.ics`** calendar
  attachment.
- **Capacity is enforced server-side inside a transaction** that holds a row lock on the
  event, so two people racing for the last place cannot both take it — over capacity means
  `WAITLISTED`. A manager can promote someone off the waitlist; that re-checks capacity under
  the same lock.
- **Responses dashboard** per event: accepted / waitlisted / declined / pending, the form
  answers as columns, the uploaded file, and a streaming **XLSX export**.

This is the app's first unauthenticated **write** surface, so it is built as one:

- `/rsvp/[token]` is a **route handler**, not a page — a page under `cacheComponents` commits
  a 200 with its prerendered shell before the lookup runs, which makes an unknown token a
  *soft* 404. Measured, not assumed. It also means the page needs **no JavaScript at all**:
  it is a plain `<form method="post">` under a `default-src 'none'` CSP.
- **One URL, two verbs.** There is no separate `/api/rsvp/` route: the token in the path
  authorises the write exactly as it authorises the read, checked on every request. With no
  session and no cookie there is no ambient authority to borrow, so no CSRF token is needed.
- **Tokens** are 192 random bits, not derived from the address, the contact or any id. Every
  miss — malformed, unknown, deleted — is the same clean 404.
- **The public page exposes only that invitee's own data**, by construction: it is built from
  a hand-written shape, not a Prisma row.
- **Every posted field is validated against the event's own `formSchema`**, looping over the
  schema rather than the posted keys, so an extra key is never even read.
- **Rate-limited per token and per IP**, in a table of its own so the campaign send budget
  cannot be corrupted by public traffic.
- **Uploads** enforce the existing `FILE_RULES`, with the size checked before the bytes are
  buffered.

Verification — including a negative control that proves the concurrency test can fail — and
the full decision table are in [docs/PLAN.md §9g](docs/PLAN.md). Two things it states plainly:
the `.ics` was validated by a strict RFC 5545 parser but **not opened in a real calendar
client**, and under the `local` storage provider an invitee's upload is web-reachable, which
needs fixing before this is public.

## What phase 7 built

Automated follow-ups — "remind everyone who hasn't responded after 3 days".

- **Sequences** (`/sequences`) — ordered steps, each with *days after the previous mail*, a
  condition (always / hasn't opened / hasn't clicked / hasn't responded to the event) and a
  template. A cap on follow-ups per contact (max 5) applies whatever the steps say. A new
  sequence is **off** until someone switches it on.
- **Enrolment** — automatic for everyone a chosen campaign actually sends to, or by hand from a
  list. A contact is enrolled in a given sequence at most once, ever.
- **The evaluator** ([`src/lib/sequences/evaluator.ts`](src/lib/sequences/evaluator.ts)) finds
  due enrolments, checks the stop conditions and the step's condition against tracking and RSVP
  state, and **enqueues** `Message` rows. It sends nothing: the phase 4 dispatcher does, with its
  quiet hours, throttle and send-time suppression check. Same two runners as the dispatcher —
  `npm run worker` (runs the evaluator every `SEQUENCE_INTERVAL_MS`, default 60 s) and
  `/api/cron/sequences`.
- **Stops, with the reason recorded** — unsubscribed, suppressed, bounced, delivery failed,
  responded to the event, sequence finished, follow-up limit reached, contact removed, or stopped
  by a person.
- **Idempotent.** Each enrolment is handled in one transaction under a row lock that enqueues and
  advances together, so running the evaluator twice (or three at once) cannot enqueue a step twice.

```bash
curl -X POST https://your-host/api/cron/sequences -H "x-cron-secret: $CRON_SECRET"
```

Decisions, the verification (including a negative control) and the known limits are in
[docs/PLAN.md §9h](docs/PLAN.md). Re-run it with `scripts/qa/phase7-check.ts`.

---

## What phase 8 built

Closing the loop — seeing what happened, learning which addresses are dead, and being
deployable.

### Reports (`/reports`)

Campaign comparison, sends over time, open and click rates, unsubscribes, bounces, event
response rates and send times, over 7 / 30 / 90 / 365 days. Exports to **XLSX** (one sheet
per section) and **CSV**.

The charts are hand-written inline SVG, server-rendered, no charting library — counts are
drawn as bars, rates are written as text, and any slot with fewer than 30 sends is drawn
pale and left unrated, because a rate off a small sample drawn as a tall bar is the
commonest way a chart lies. The send-times histogram is captioned to say what it actually
is: a record of when *this system* sent, shaped far more by the throttle and the quiet-hours
window than by recipient behaviour.

Two things the screen is careful about:

- **"Delivered" means no bounce report arrived**, which is an absence of bad news rather
  than confirmation. SMTP issues no delivery receipts.
- **The bounce poller's own state is at the top of the page**, above every number it
  affects — because a zero bounce count means three different things (nothing bounced,
  nothing has been read, or no poller exists) and they are not interchangeable.

The XLSX leads with a sheet of those caveats, so a spreadsheet forwarded to someone else
does not arrive without them.

### IMAP bounce poller

The real gap in SMTP-only delivery: there are no webhooks, so the only report that an
address is dead is the bounce the mail server mails back.

- **Polls the sending mailbox** over IMAP (Settings → Bounce handling, the same pattern as
  SMTP). Note it is the account campaigns are *sent from* — the envelope sender is what a
  DSN comes back to.
- **Parses** `multipart/report` with `message/delivery-status` (RFC 3464), RFC 5965 ARF
  complaints, and the non-standard reports Exchange, qmail and sendmail send, which are
  scraped from their text. The MIME walk is hand-written because `mailparser` silently
  drops the `message/delivery-status` part — the one that carries the recipient and the
  status code.
- **Classifies conservatively.** A 5.x.x is only *hard* when it says the **address** is
  wrong. A full mailbox (5.2.2), a message too large, a rate limit and the whole 5.7.x
  policy subclass are all **soft** — 5.7.x means the receiver did not like *us*, and a
  list that auto-suppresses on it deletes itself the first time a provider starts blocking
  the sending domain. Hard bounces suppress immediately; soft bounces are counted and
  suppress only after `bounceSoftThreshold` (default 4) inside a 14-day window. Anything
  ambiguous is soft. An out-of-office is never a bounce.
- **Correlates by a signed `Message-ID`** — `if1.<messageId>.<hmac>@<domain>`, set by the
  dispatcher. Not VERP: a probe against the real mail server
  (`scripts/qa/phase8-verp-probe.ts`) got `550 Sender verify failed` for a foreign envelope
  sender, so VERP is not available on this host without a mail-admin change.
- **A stranger cannot suppress an address.** The sending mailbox is public, and anyone can
  post a forged DSN naming anyone. Only a bounce that resolves to a message this app
  actually sent — proved by an HMAC only this app can generate — is allowed to suppress.
  A bounce matched by email address alone is recorded, shown as *needs review*, and acted
  on by nobody but a human.
- **Runs from both runners**, like everything else: `npm run worker` (every
  `BOUNCE_INTERVAL_MS`, default 5 minutes) and `/api/cron/bounces`.
- **Surfaced** on each campaign and on `/reports`.

```bash
curl -X POST https://your-host/api/cron/bounces -H "x-cron-secret: $CRON_SECRET"
```

### Deployment

- **[`Dockerfile`](Dockerfile)** — one file, four targets (`deps` → `builder` → `web` /
  `worker` / `migrate`), so the web app and the worker can never be different builds of
  the dispatcher they share a queue through.
- **[`docker-compose.yml`](docker-compose.yml)** — Next.js + MariaDB + the worker, with
  migrations as a one-shot both services wait on, and the worker supervised with
  `restart: unless-stopped` and a 40-second stop grace period so SIGTERM can finish the
  message in flight and release the rest of its claim.
- **[`docs/RUNBOOK.md`](docs/RUNBOOK.md)** — env vars, migrations, the first admin, worker
  setup under systemd or pm2, backups and restore, and a symptom-to-cause table.
- **[`docs/DELIVERABILITY.md`](docs/DELIVERABILITY.md)** — SPF, DKIM and DMARC with the
  commands to verify them rather than assume them, the warm-up schedule (100/day for a
  week, then 300, then 1,000 — **do not launch 10,913 on day one**), confirming the mail
  host's real per-hour cap, one-click unsubscribe, and always sending the plain-text part.
- **Vercel** — `vercel.json` carries per-minute cron schedules, which **require Pro**.
  Verified against Vercel's current documentation: Hobby cron runs **once per day** with
  per-hour precision, which makes bulk sending there useless — one daily invocation sends
  about five emails. On Hobby, drive `/api/cron/*` from an external pinger with the
  `CRON_SECRET` instead, or run the VPS worker.

Decisions, the full verification and the known limits are in
[docs/PLAN.md §9i](docs/PLAN.md). Re-run the checks with:

```bash
node scripts/qa/smtp-sink.mjs 2525 /tmp/sink.log &
npx tsx scripts/qa/phase8-check.ts            # 42 assertions, real IMAP + real dispatcher
npx tsx scripts/qa/phase8-check.ts --live-only  # what the parser makes of the real mailbox
```

> **Honest status of the live bounce test.** Four messages went to genuinely dead addresses
> at Google, Microsoft, Yahoo and a no-MX domain. At the time of writing the relay had not
> yet returned a report, so **no claim is made that the parser handles those providers'
> live output** — the bounce fixtures in `src/lib/bounces/fixtures.ts` are hand-written and
> say so. The pipeline itself *is* verified end to end against the real IMAP server, by
> appending reports to a folder on it and reading them back.
>
> **`docker compose up` has not been run**, because Docker is not installed on the machine
> this was built on. The compose file parses, its start-order graph is right and the
> standalone build it copies exists; the image build is unverified.

---

## Architecture notes

**The send queue works on both a VPS and Vercel.** A 10,000-recipient campaign cannot
be one long SMTP session inside a serverless function, so the queue lives in MySQL and
sending is claim-based: one `dispatchChunk()` function, called either by a long-running
`scripts/worker.ts` on a VPS (production) or by `/api/cron/dispatch` on Vercel
(demo/staging). There is no second implementation to keep in sync.

**Running the sender.** On a VPS, `npm run worker` under pm2 or systemd
(`pm2 start npm --name inviteflow-worker -- run worker`). Anywhere else, have something
call the endpoint once a minute:

```bash
curl -X POST https://your-host/api/cron/dispatch -H "x-cron-secret: $CRON_SECRET"
```

**Dev MariaDB is 10.4, which has no `SELECT ... SKIP LOCKED`.** The queue claims rows with
an atomic `UPDATE ... LIMIT` instead. Do not introduce `SKIP LOCKED`.

**SMTP gives no bounce webhooks.** Hard-bounce handling needs an IMAP poller on the
`info@` mailbox (phase 8). Until then, bounces are manual — the main cost of SMTP-only
delivery.

**Sending defaults are conservative on purpose** (300/hour, 2000/day, 10s delay). Confirm
the mail host's real caps before raising them; exceeding a provider limit can get the
account throttled mid-campaign.

---

## Conventions

- Every form uses `react-hook-form` + a `zod` schema, and the schema is **shared** between
  the client and its API route so both enforce the same rules — see
  [src/lib/validation/auth.ts](src/lib/validation/auth.ts).
- Shared form/button/card styles live as classes in `globals.css`, not repeated per screen.
- Pages whose content is entirely session-derived set `export const instant = false`,
  opting out of Next 16's `cacheComponents` prerender pass.
- `src/proxy.ts` is the middleware file — Next 16 renamed the convention.

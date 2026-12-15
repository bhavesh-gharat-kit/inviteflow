# InviteFlow — Bulk Email & Invitation Platform

**Project plan — v1**
Working folder: `/home/bhavesh/projects/inviteflow`
Name is a placeholder; rename before scaffolding if you prefer something else.

---

## 1. What this replaces / why

The existing Python pipeline (`marketing/send_emails.py` + per-project
`generate_templates.py`) stays exactly as it is — it keeps handling the 7 cold-outreach
sectors. InviteFlow is a **separate** product for the new use-cases: inviting colleges to
a hackathon, teams to a cricket tournament, attendees to a webinar, plus any plain
bulk-email campaign.

What the Python scripts do well and this platform must keep:

| Python behaviour | Carried forward as |
|---|---|
| Dry-run by default (nothing sends without `--live`) | Mandatory preview screen before any send |
| `TEST_MODE` + `TEST_EMAILS` | Test-mode toggle in Settings + "Send test to me" |
| `Type "SEND" to proceed` | Confirmation modal requiring the recipient count typed |
| `sent_log.csv` dedup | `Message` table unique on (campaign, contact) + suppression list |
| Session rotation every 50 mails | `batchSize` — SMTP reconnect per batch |
| 10s delay between sends | `delayMs` throttle setting |
| `--workers N` threads | `concurrency` setting, queue claim-based |
| `List-Unsubscribe` header | Header **plus** a real one-click unsubscribe page |
| PDF/DOCX auto-attach | Per-campaign attachments via pluggable storage |

What it adds: a UI, a database, admin + team logins, template editing with merge tags,
CSV import with column mapping, open/click tracking, follow-up sequences, tokenized RSVP
pages, scheduling, and pause/resume on a running campaign.

---

## 2. Decisions locked

| Area | Decision |
|---|---|
| Logins | Admin + team sub-accounts (roles). Invitees never log in. |
| Delivery | SMTP only (`mail.kumarinfotech.com`), via nodemailer |
| Hosting | Must run on **both** VPS and Vercel from one codebase |
| Database | MySQL + Prisma |
| Storage | Pluggable `local \| s3 \| mediahost` — port `src/utils/upload` from reliableverify |
| Python pipeline | Untouched, kept separate |
| Send limits | Fully configurable in admin Settings, conservative defaults |
| Campaign model | Generic Campaign is the core; Event is optional metadata that unlocks RSVP |
| RSVP | Unique tokenized link per recipient, no login, no public open form in v1 |
| Channels | Email only |

---

## 3. Stack

Mirrors reliableverify so conventions, snippets and muscle memory transfer directly.

- **Next.js 16** App Router, **React 19**, TypeScript
- **Tailwind v4** + `lucide-react` + `react-hot-toast`
- **react-hook-form** + **zod** for every form
- **NextAuth v4** Credentials provider + **bcryptjs**, JWT sessions
- **Prisma 6** + **MySQL**
- **nodemailer** — new dependency (reliableverify uses HTTP email APIs; we need raw SMTP)
- **exceljs** (XLSX) + a CSV parser for imports/exports
- **jspdf / exceljs** for report exports
- DB-backed `Settings` cache layer, ported from `src/lib/settings.ts`
- Storage: `src/utils/upload` copied wholesale, `MEDIAHOST_PROJECT_NAME` pointed at a new project

---

## 4. The core architectural problem: SMTP on two very different hosts

A 10,000-recipient campaign cannot be one long SMTP session on Vercel — serverless
functions are capped (60s on Pro). So **the queue lives in MySQL and sending is
claim-based**, with two interchangeable runners calling one shared function.

```
                 ┌─────────────────────────────────┐
                 │  src/lib/sending/dispatcher.ts  │
                 │  dispatchChunk({ budgetMs })    │  ← ALL sending logic lives here
                 └────────────┬────────────────────┘
                              │
            ┌─────────────────┴──────────────────┐
            │                                    │
  VPS: scripts/worker.ts              Vercel: /api/cron/dispatch
  long-lived loop, pm2/systemd        Vercel Cron hits it every minute
  budgetMs = Infinity                 budgetMs = 50_000, maxDuration = 60
```

### Queue mechanics

`Message` rows are created when a campaign is launched (one per recipient,
status `PENDING`). A runner then:

1. **Reclaims stale work** — any row `CLAIMED` with `claimedAt < now - 10min` goes back
   to `PENDING` (covers a crashed worker or a timed-out function).
2. **Checks the rate budget** — reads `SendCounter` rows for the current hour/day;
   if the cap is hit, returns immediately.
3. **Claims a batch atomically** —
   `UPDATE messages SET status='CLAIMED', claimed_by=?, claimed_at=NOW() WHERE status='PENDING' AND next_attempt_at <= NOW() ORDER BY priority, id LIMIT ?`
   then selects those rows by `claimed_by`. This is safe with any number of concurrent
   runners without needing `SKIP LOCKED`.
4. **Opens one SMTP connection**, sends each message with `delayMs` between, renders the
   template per contact, increments `SendCounter`, writes a `Message` status of `SENT` or
   `FAILED` (with `attempts++` and backoff in `nextAttemptAt` for retryable SMTP errors).
5. **Closes the connection** at `batchSize` or when `budgetMs` is nearly exhausted.

Because the VPS worker and the Vercel cron route call the same `dispatchChunk()`, there is
no second implementation to keep in sync. `RUNNER_MODE=worker|cron` is documentation only.

> **Flag — Vercel Cron granularity.** On Vercel's Hobby plan cron jobs run only once per
> day, which makes bulk sending there useless; per-minute cron needs Pro. Verify current
> limits before relying on it. Fallback that works on any plan: an external pinger
> (cron-job.org / UptimeRobot / your VPS crontab) calling
> `POST /api/cron/dispatch` with the `CRON_SECRET` header. **The VPS worker is the
> recommended production path; Vercel is the demo/staging path.**

### Throttle settings (admin UI, DB-backed)

`delayMs` · `batchSize` (reconnect interval) · `concurrency` · `maxPerHour` ·
`maxPerDay` · `quietHours` (e.g. no sending 22:00–07:00 IST) · `perDomainPerMinute`
(cap mails/minute to one recipient domain — real inbox-placement lever for gmail.com).

Defaults until your host's actual limits are known: **300/hour, 2,000/day, 10s delay,
50 per connection, concurrency 1.** Raise deliberately after warm-up.

---

## 5. Data model (Prisma, MySQL)

Grouped; field lists are indicative, not final.

**Auth & admin**
- `User` — email (unique), passwordHash, name, role `ADMIN|MANAGER|VIEWER`,
  status `ACTIVE|INACTIVE|LOCKED`, forcePasswordChange, failedAttempts, lockedUntil, lastLoginAt
- `Setting` — key/value, read through the cached `Settings` layer
- `AuditLog` — userId, action, entity, entityId, meta JSON, ip, createdAt

**Contacts**
- `Contact` — email (normalized lowercase, unique), name, organisation, phone, city, state,
  type, website, `customFields` JSON (absorbs any extra CSV column), source, status
- `ContactList` — name, description, counts
- `ContactListMember` — contactId × listId (composite PK)
- `Suppression` — email, reason `UNSUBSCRIBED|BOUNCED|COMPLAINED|MANUAL|INVALID`, note, createdAt.
  **Checked before every single send, globally.**
- `ImportBatch` — filename, storageUrl, mapping JSON, counts (created/updated/duplicate/invalid), status.
  Lets you undo a bad import.

**Templates**
- `Template` — name, subject, htmlBody, textBody, `variables` JSON (discovered merge tags),
  isBilingual, attachments relation, version, updatedBy

**Campaigns & sending**
- `Campaign` — name, templateId, eventId (nullable), status
  `DRAFT|SCHEDULED|SENDING|PAUSED|COMPLETED|CANCELLED|FAILED`, scheduledAt, startedAt,
  completedAt, fromName, fromEmail, replyTo, isTestMode, throttle overrides JSON, counters
- `CampaignList` — campaignId × listId (audience = union of lists minus suppression minus already-sent)
- `Message` — campaignId, contactId, email, status
  `PENDING|CLAIMED|SENT|FAILED|SKIPPED`, subject (rendered), claimedBy, claimedAt, attempts,
  nextAttemptAt, sentAt, error, openedAt, openCount, clickCount, unique (campaignId, contactId)
- `SendCounter` — bucket (`2026-10-26T14` / `2026-10-26`), scope, count — the rate-limit ledger
- `Attachment` — name, storageUrl, size, mimeType, provider (via `utils/upload`)

**Tracking**
- `TrackedLink` — campaignId, slug, originalUrl, urlHash; unique (campaignId, slug) and (campaignId, urlHash)
- `LinkClick` — linkId, messageId, userAgent, createdAt (no IP stored)
- `UnsubscribeToken` — token (unique, random), email, messageId?, campaignId?, usedAt, resubscribedAt.
  Outlives its message and contact on purpose; the address lives here, never in a URL.
- `Message.trackingToken` — the random id in that message's pixel and click URLs

**Events & RSVP**
- `Event` — name, type `HACKATHON|TOURNAMENT|WEBINAR|SEMINAR|CUSTOM`, description, startsAt,
  endsAt, venue, city, capacity, registrationDeadline, bannerUrl, `formSchema` JSON, slug
- `Invitation` — eventId, contactId, token (opaque random, indexed), status
  `INVITED|VIEWED|ACCEPTED|DECLINED|WAITLISTED`, respondedAt, unique (eventId, contactId)
- `RsvpResponse` — invitationId, `answers` JSON, teamName, participantCount, attachments relation, submittedAt

**Sequences**
- `Sequence` — name, eventId/campaignId scope, isActive
- `SequenceStep` — order, offsetDays, condition `ALWAYS|NO_OPEN|NO_CLICK|NO_RSVP`, templateId
- `SequenceEnrollment` — sequenceId, contactId, currentStep, nextRunAt, status, stoppedReason

---

## 6. Feature detail

### 6.1 Users & roles
Admin creates a sub-account → system mails a temporary password → `forcePasswordChange`
forces a reset on first login (same flow as reliableverify, including account lockout
after N failed attempts and the no-user-enumeration login response).

| | ADMIN | MANAGER | VIEWER |
|---|---|---|---|
| Contacts & lists, import | ✅ | ✅ | read + export |
| Templates | ✅ | ✅ | read |
| Create / launch campaigns | ✅ | ✅ | ❌ |
| Pause / cancel a live send | ✅ | ✅ | ❌ |
| Events & RSVP responses | ✅ | ✅ | read + export |
| Users, Settings, SMTP, Audit log | ✅ | ❌ | ❌ |

Enforced twice: `middleware.ts` guards the `(roles)` route groups, and every API route
calls a `requireRole()` helper — never UI-only.

### 6.2 Contacts & CSV import
Upload CSV/XLSX → **column-mapping screen** (your header → platform field, unmapped
columns land in `customFields`) → **dry-run preview** showing counts of new / duplicate /
invalid / suppressed with a sample table → commit under an `ImportBatch`. Dedup on
normalized email. Your existing `master-prospect-list*.csv` files import directly
(`company_name → organisation`, `type/city/state/phone/website` map 1:1).

### 6.3 Templates & merge tags
Editor with subject + HTML + plain-text bodies, a merge-tag palette, and a live preview
rendered against a real contact you pick. Bilingual (Hindi + English) stays as it is
today — one template containing both language blocks, not two templates.

Tags: `{{contact.organisation}}`, `{{contact.city}}`, `{{contact.type}}`,
`{{event.name}}`, `{{event.startsAt}}`, `{{event.venue}}`, `{{rsvp_url}}`,
`{{unsubscribe_url}}`. Fallbacks via `{{contact.organisation|Team}}` — important, since a
lot of rows have blank fields. Rendering is a small hand-written interpolator (no `eval`,
no template engine), **HTML-escaping by default**, with `{{{raw}}}` for deliberate raw
insertion.

Rendered at **send time**, not pre-generated as files like the Python version — so fixing
a typo mid-campaign fixes every unsent mail.

### 6.4 Campaign flow
`Draft` → pick template → pick lists → attachments → from/reply-to → schedule or send now
→ **Preview screen** (final recipient count, how many were dropped as suppressed /
already-sent / invalid, one fully rendered sample, estimated completion time given the
throttle) → **confirmation modal requiring the recipient count typed** → `SENDING`.

Live campaign view: progress bar, sent/failed/remaining, per-minute rate, live failure
list, **Pause** and **Cancel** buttons (pause flips status; the dispatcher stops claiming
for that campaign). Resume picks up exactly where it stopped — nothing re-sends, because
`Message` rows carry their own state.

### 6.5 Tracking (what's honestly achievable over plain SMTP)
- **Opens** — 1×1 transparent GIF at `/api/t/o/[messageToken]`. Treat as a weak signal:
  image proxies and blocked images make this undercount, Apple Mail Privacy Protection
  makes it overcount.
- **Clicks** — links rewritten to `/api/t/c/[messageToken]/[linkSlug]` → 302 to the
  original. This is the signal worth acting on.
- **Unsubscribe** — `/u/[token]`, one click, writes a `Suppression` row. Headers sent:
  `List-Unsubscribe` **and** `List-Unsubscribe-Post: List-Unsubscribe=One-Click`
  (Gmail/Yahoo bulk-sender requirements).
- **Bounces** — SMTP gives no webhooks. **Built in phase 8:** an IMAP poller reads the
  sending mailbox, parses DSN reports (and the non-standard ones), and suppresses hard
  bounces. Two things to know: the mailbox is the account campaigns are *sent from*
  (`info@batchly.kumarinfotech.com` on this install, not `info@kumarinfotech.com` — the
  envelope sender is what a DSN comes back to); and only a bounce that can be *proved* to
  be about a mail this app sent may suppress anything, because the mailbox is a public
  address anyone can post a forged report to. See §9i.

### 6.6 Events & tokenized RSVP
Create an event, define the response form (team name, participant count, roster file
upload, free-text questions) via `formSchema`, attach it to a campaign. Each recipient's
mail carries `{{rsvp_url}}` = `/rsvp/<token>`, which opens a prefilled page — no login.
Accept / Decline, fill the form, optionally upload a roster; on submit they get a
confirmation email with an `.ics` calendar attachment. Capacity enforced with automatic
waitlisting. Dashboard: accepted / declined / pending / no-response, exportable to XLSX.

### 6.7 Follow-up sequences
`/api/cron/sequences` (nightly, or the worker's second loop) evaluates enrolments, checks
each step's condition against tracking + RSVP state, and enqueues the next step's
`Message` rows — sent by the same dispatcher. Stops on unsubscribe, RSVP, or max steps.
"Stop on reply" was pencilled in for phase 8 alongside the IMAP poller and is **not
built**: the poller reads the mailbox and deliberately walks past ordinary human mail
without touching it, so the machinery is there but the feature is not. Still open — §10.

---

## 7. Route layout

**Revised during phase 0:** one dashboard tree gated by permission, rather than the
parallel `(roles)/admin` and `(roles)/manager` trees originally sketched. All three roles
see the same screens with fewer buttons, so a tree per role would have meant maintaining
two copies of every page. (reliableverify genuinely needs its four trees — a client and a
subadmin there see different applications.)

```
src/app
  (auth)/login · change-password                 [built]
  (dashboard)/
      dashboard · users · settings · audit-logs  [built]
      contacts · contacts/[id] · lists · lists/[id]           [built, phase 2]
      import · import/new · import/[id] · suppression         [built, phase 2]
      templates · templates/new · templates/[id]              [built, phase 3]
      campaigns · campaigns/new · campaigns/[id]                  [built, phase 4]
      campaigns/[id]/preview · campaigns/[id]/edit            [built, phase 4]
      events · events/new · events/[id] · events/[id]/edit    [built, phase 6]
      sequences · sequences/new · sequences/[id] · sequences/[id]/edit   [built, phase 7]
      reports                                                 [built, phase 8]
  forbidden                                      [built]
  rsvp/[token]                        public, tokenized — a route handler (GET renders,
                                      POST submits), NOT a page: see §9g  [built, phase 6]
  u/[token]                           public unsubscribe page (a route handler, not a page) [built, phase 5]
  api/auth/[...nextauth]                         [built]
  api/auth/change-password                       [built]
  api/**                              CRUD, all behind requirePermission()
  api/campaigns/**                    CRUD + launch/actions/progress [built, phase 4]
  api/cron/dispatch                   sender chunk   (CRON_SECRET)  [built, phase 4]
  api/cron/sequences                  follow-up pass (CRON_SECRET)  [built, phase 7]
  api/cron/bounces                    IMAP poll      (CRON_SECRET)  [built, phase 8]
  api/reports/export                  CSV + XLSX                    [built, phase 8]
  api/sequences/** · [id]/active · [id]/enrol · [id]/enrolments/[eid]/stop   [built, phase 7]
  api/t/o/[token] · api/t/c/[token]/[slug]               [built, phase 5]
  api/t/u/[token] · api/t/u/[token]/resubscribe          [built, phase 5 — the List-Unsubscribe POST target]
  api/events/** · api/events/[id]/responses/export       [built, phase 6]
  (no api/rsvp/[token]: the public page's own POST is the single write surface — §9g)
src/lib
  prisma.ts · auth.ts · settings.ts · rbac.ts · nav.ts   [built]
  users.ts · audit.ts · audit-query.ts · passwords.ts    [built, phase 1]
  validation/                                            [built]
  sending/smtp.ts · sending/system-emails.ts             [built, phase 1]
  sending/{dispatcher,throttle,audience,attachments}.ts   [built, phase 4]
  campaigns/{service,form-options}.ts                     [built, phase 4]
  templates/{render,tags,service,starter,contact-options}.ts   [built, phase 3]
  contacts/{import,file-reader,mapping,upload,identity,query,service,lists,export}.ts   [built, phase 2]
  sending/suppression.ts                                  [built, phase 2 — phase 4's dispatcher calls it]
  tracking/{tokens,links,service}.ts                      [built, phase 5]
  events/{rsvp,ics,form-schema,service,export,public-page,rate-limit}.ts   [built, phase 6]
  sequences/{decide,evaluator,service}.ts · cron-auth.ts   [built, phase 7]
  bounces/{mime,parse,classify,message-id,poller,service}.ts   [built, phase 8]
  reports/{service,export}.ts                              [built, phase 8]
src/proxy.ts                          page guard (Next 16's name for middleware) [built]
src/utils/upload/                     ported from reliableverify                 [built]
scripts/create-user.ts                CLI account creation                       [built]
scripts/worker.ts                     VPS long-running runner                    [built, phase 4]
                                      (+ the bounce poll loop, phase 8)
Dockerfile · docker-compose.yml · vercel.json                                [built, phase 8]
docs/RUNBOOK.md · docs/DELIVERABILITY.md                                     [built, phase 8]
```

---

## 8. Build phases

| Phase | Scope | Est. |
|---|---|---|
| 0 | ~~Scaffold, Prisma + MySQL, NextAuth, layouts, Settings layer, port `utils/upload`~~ — **done** | 1 d |
| 1 | ~~Users, roles, middleware guards, audit log, forced password change~~ — **done** (+ Settings screen and the transactional SMTP mailer) | 2 d |
| 2 | ~~Contacts, lists, CSV/XLSX import with mapping + dry-run, suppression~~ — **done** (+ undoable import batches, CSV export) | 3 d |
| 3 | ~~Templates, merge-tag renderer, live preview, send-test~~ — **done** | 2 d |
| 4 | ~~Campaigns, the MySQL queue, `dispatchChunk()` + both runners, throttle, preview/confirm/pause~~ — **done** | 5 d |
| 5 | ~~Open/click tracking, unsubscribe page + one-click headers~~ — **done** (+ per-campaign engagement stats, resubscribe, preview warnings) | 2 d |
| 6 | ~~Events, tokenized RSVP pages, form schema, responses dashboard, .ics, exports~~ — **done** (+ a no-JavaScript public page, per-token/per-IP rate limiting, manual waitlist promotion) | 4 d |
| 7 | ~~Follow-up sequences~~ — **done** (+ stop sweeps, a hard follow-up ceiling, per-step hidden campaigns, a QA harness with a negative control) | 2 d |
| 8 | ~~Reports dashboard, IMAP bounce poller, Docker Compose + Vercel deploy docs~~ — **done** (+ a signed Message-ID for bounce correlation, a forgery-resistant suppression rule, a deployment runbook and a deliverability checklist) | 3 d |
| 9 | ~~WhatsApp marketing: E.164 phone normalisation, Meta template sync **and** submission, WhatsApp campaigns with their own claim-based queue and dispatcher, a signed status webhook, STOP opt-out~~ — **done** (+ a parameter-mapping editor, blank-parameter risk quantified on the preview, delivery/read receipts that keep arriving after the queue empties) | 4 d |

Ready-to-paste session prompts for each phase, with the model to use, are in
[PHASE-PROMPTS.md](PHASE-PROMPTS.md).

Phase 4 is the one that matters — everything else is CRUD around it. A usable system
exists at the end of phase 4; phase 6 is what makes it an *invitation* platform.

Phase 6 is now in, and with it the thing the product is named for: an event, a
response form defined as data, and a tokenized `/rsvp/<token>` page that an invited
college or team opens without an account. It is also the first unauthenticated
**write** surface in the app — §9g records what that cost and how it is defended.

Phase 4 is now in. The platform can send a campaign end to end on a VPS or on a
serverless host from the same `dispatchChunk()`. Phase 5 adds tracking and one-click
unsubscribe; what is still missing before a real 10k send is bounce handling (phase 8)
and the deliverability must-dos in section 9.

---

## 9. Deliverability — must-dos before the first real send

1. **SPF, DKIM, DMARC** on `kumarinfotech.com`, verified. Without DKIM, 10k mails/day
   will land in spam regardless of how good this platform is.
2. **Ask your mail host the actual per-hour / per-day cap.** A shared cPanel mail server
   commonly caps at a few hundred per hour; exceeding it gets the IP throttled or the
   account suspended mid-campaign.
3. **Warm up** — 100/day for a week, then 300, then 1,000. Don't launch 10,913 on day one.
4. Always send a plain-text alternative alongside the HTML (the Python script already does
   this; keep it).
5. No link shorteners, no image-only emails, honest subject lines.
6. One-click unsubscribe honoured instantly.

---

## 9a. Decisions taken while building phase 0

| Decision | Why |
|---|---|
| **Prisma pinned to 6.19.2**, not 7 or 8 | Same major as reliableverify, so the `prisma-client-js` generator and the `lib/prisma.ts` singleton pattern transfer unchanged. npm otherwise resolved `prisma@8.0.0-rc` — a release candidate, mismatched against client 7. Worth revisiting once 7 becomes the house default. |
| **`@auth/prisma-adapter` dropped** | Credentials + JWT sessions never touch an adapter, and it pulled in `@auth/core`, which accounted for most of the install's vulnerability warnings. |
| **Dev port 3100** | Port 3000 on this machine is the Batchly dev server. |
| **`cacheComponents` kept on** | Session-derived pages opt out individually with `export const instant = false`, keeping the caching model available for the public RSVP and unsubscribe pages later. |
| **`uuid` dependency removed from the ported upload code** | Node's built-in `crypto.randomUUID()` does the same job. |
| **`btn` declared as a Tailwind `@utility`** | Tailwind v4 cannot `@apply` a class declared inside `@layer components`, which the variant classes need to do. |
| **One dashboard tree, permission-gated** | See section 7. |

Remaining `npm audit` warnings all originate in next-auth v4's own transitive
dependencies. Moving to Auth.js v5 would clear them but diverges from the reliableverify
pattern — a decision worth taking deliberately rather than as a side effect.

## 9b. Decisions taken while building phase 1

| Decision | Why |
|---|---|
| **`getSessionUser()` re-reads role/status from the DB** on every call | The JWT lives 8 h; trusting its role meant a demoted or deactivated admin kept their access until it expired. A deactivated user's token now resolves to "no user" immediately. The proxy still reads the JWT (edge, no Prisma), so admin pages also re-check the live role server-side. |
| **`/login?expired=1`** is exempt from the proxy's "already signed in → dashboard" bounce | Without it, a still-signed-in but deactivated token looped between `/login` and `/dashboard`. |
| **"Last admin" = the only ADMIN whose status is not `INACTIVE`** | A temporarily `LOCKED` admin still counts. The check runs inside a transaction holding `SELECT … FOR UPDATE` on the admin rows, so two admins demoting each other at once cannot both succeed. |
| **Account creation never fails because of mail** | The row is created, the SMTP error is returned (`emailSent: false, emailError`) and audited as `user.credentials.failed`. Fix SMTP, then use *Reset password* to send credentials. The temp password is never returned by the API. |
| **Settings form sends only dirty fields** | Keeps unchanged secrets out of the request, and stops an env-derived default being frozen into the DB just because the form was saved. |
| **Secrets have no "clear" action in the UI** | A blank secret means "untouched". Blank in the DB falls back to the env var anyway; clearing a secret outright needs a DB edit. |
| **Test email goes only to the signed-in admin's own address** | The endpoint takes no recipient, so it cannot be used to mail third parties. It uses the *saved* settings. |
| **System email ignores `sendTestMode`** | Credentials are transactional; each send logs which path it took. Phase 4's dispatcher is where test mode diverts mail. |
| **Delete-user exists (with the same self / last-admin guards)** | The brief names it in the rules; deactivation is still the normal path. Audit rows survive (`userId` is set null). |

## 9c. Decisions taken while building phase 2

| Decision | Why |
|---|---|
| **`Contact.email` is nullable**, with a second unique key `identityKey` for contacts that have none | 10,586 of the 21,563 prospect rows have no email. They are real prospects (phone / website outreach) and must not be dropped — but "unique email" alone cannot dedupe them, so a re-import would create all of them twice. `identityKey` is a SHA-1 of name / organisation / phone / city / state / website (+ a custom `address` column if the file has one). It is set only while `email` is null. |
| **One pass serves both the dry-run and the commit** (`runImport` in `lib/contacts/import.ts`) | The preview numbers come from the exact code that decides what gets written, so they cannot drift from the result. The only difference is whether the writes at the end of each chunk happen. |
| **Every row lands in exactly one bucket**, tested in this order: invalid → suppressed → duplicate-in-file → already-exists → new | The five counts always sum to the data-row count, which makes "re-import = all duplicates" checkable by arithmetic. A suppressed address is skipped even if it already exists as a contact. |
| **Already-existing contacts are never updated by an import** | An import is additive. Overwriting hand-edited contacts from a stale file is the dangerous direction; an "update existing" mode can be added behind an explicit option. Existing contacts *do* join the chosen list. |
| **Suppression is keyed on the email address, not on a Contact row** | A suppressed address stays suppressed when its contact is deleted, re-imported, or never existed. Imports skip suppressed rows (no contact is created); phase 4's dispatcher must call `isSuppressed()` / `filterSuppressed()` from `lib/sending/suppression.ts`. |
| **Undo is exact because provenance is recorded** | `Contact.importBatchId` = the batch that *created* it; `ContactListMember.importBatchId` is set only on memberships the batch *added*; `ImportBatch.listCreated` marks a list the import made. Undo deletes precisely those (one transaction) and removes a batch-created list only if it is still empty. Contacts and memberships that pre-existed are untouched. Verified by table checksums before/after. |
| **Rows are written per chunk of 2,000 inside one transaction**, with `createMany({ skipDuplicates })` | On this machine the cost is dominated by commit latency (~250 ms each), so contacts + memberships share one commit per chunk. `skipDuplicates` means a concurrent import costs a row, not the chunk; the shortfall is reported as "already exists". A chunk that fails rolls back and is not counted. |
| **A failed commit leaves the batch `FAILED` and undoable** | Chunks before the failure are committed; Undo removes exactly those. A failure before anything was written (bad mapping, unreadable file) puts the batch back to `UPLOADED` so it can be retried. |
| **The batch is claimed atomically** (`UPDATE … WHERE status = 'UPLOADED'`) | A double-click or two tabs cannot import twice — the second gets a 409 (tested with two concurrent commits). |
| **Column mapping is remembered per header "shape"** (`ImportMapping`, SHA-1 of the sorted, normalised header row) | Any export with the same columns gets its mapping pre-filled, regardless of filename. A standard field is only auto-suggested once, so "Email" and "Alt Email" never both claim `email`. |
| **`address` is not a platform field** — it lands in `customFields` | §5 does not list one. It still participates in the identity key. Promote it to a column when venue/postal mail needs it. |
| **Values longer than a column are truncated**, not rejected | Widths mirror the schema (`FIELD_LIMITS`). Nothing in the real data comes near them. |
| **CSV export neutralises spreadsheet formulas** | Cells starting `=` or `@` (and `+`/`-` unless the cell is a phone-style number) get a leading apostrophe, so a hostile import cannot plant a formula in an exported file. |
| **Only `.csv` and `.xlsx`; first sheet only** | `.xls` needs a second parser; the upload error says to re-save as `.xlsx`. Other sheets are ignored rather than merged. XLSX is streamed (ExcelJS reader), CSV via `csv-parse`; delimiter (`,` `;` tab `|`) is sniffed from the header line. |
| **`/import` pages are guarded server-side** for `contacts.write`, not just hidden from the sidebar | Same pattern as `/users`. VIEWERs can browse contacts, lists, suppression and export CSV. |

### Measured on the real file (`master-prospect-list-merged.csv`, 21,563 rows, 4.4 MB)

Dev MariaDB 10.4 on the workstation, Next dev server, one request per step.

| Step | Time |
|---|---|
| Upload + read header + sample | 0.3–0.8 s |
| Dry-run (reads and classifies all rows, writes nothing) | ~2.7 s engine / ~3.2 s wall |
| Commit, 21,497 contacts + 21,497 list memberships | **~14.4 s engine / ~14.9 s wall** |
| Re-import of the same file | ~3 s, **0 created** |
| Undo | ~6.8 s |

Memory is bounded by the chunk, not the file: peak RSS 499 MB for the 21.5k-row file vs 561 MB for a 64.7k-row file (bare Node process, ~170 MB baseline; most of the rest is Prisma's engine buffering 2,000-row statements). 64.7k rows commit in ~51 s.

Counts for the real file: 21,497 created (10,586 with no email), 63 duplicate-in-file, 1 invalid (`hareeshkumartutorials.@gmail.com` — trailing dot in the local part, rejected by the email validator), 2 suppressed (one suppressed address that appears twice in the file). With nothing suppressed it is 21,498 created / 64 duplicates / 1 invalid.

### Known gaps / things to decide

- **Uploaded import files are web-reachable under the local provider.** `utils/upload` writes to `public/uploads/…`, which Next serves statically. The names carry a timestamp and a random suffix, but the URL is not an access control, and the file is a full contact list. `/public/uploads/` is now gitignored. Before this goes anywhere public: store imports outside `public/` and read them through an authenticated route, or use the `s3`/`mediahost` provider with a private bucket.
- **The 15 MB document limit** (`FILE_RULES`) caps an import at roughly 70k rows of this shape. Raise it deliberately if larger lists are expected.
- **Import runs inside the request.** Fine on a VPS (`maxDuration` is set to 300 s on the routes); on Vercel's shorter limits a 20k-row import would need to move to a background runner like phase 4's.
- **An invalid email drops the row** (reported with its row number and reason in the preview), rather than importing the contact without an address. Say so if you would rather keep those as email-less contacts.
- **Removing a suppression needs only `contacts.write`.** It is audited (`suppression.remove`) and the dialog warns for UNSUBSCRIBED / COMPLAINED addresses; make it admin-only if you want a harder gate.

## 9d. Decisions taken while building phase 3

| Decision | Why |
|---|---|
| **The renderer is a hand-written scanner** (`lib/templates/render.ts`) | Tags are looked up by name in a fixed table, never evaluated: no `eval`, no `Function`, no engine. Values are inserted once and never re-scanned, so a contact field containing `{{contact.email}}` prints literally rather than leaking another field (tested). |
| **HTML-escape by default; `{{{raw}}}` is the only opt-out.** Text body and subject are *not* escaped | Escaping the text part would print `&amp;` to the reader. Escapes `& < > " '`, so a value cannot break out of an attribute either. Fallbacks are escaped like values. |
| **Links are scheme-checked** — `contact.website` and `*_url` render empty in HTML unless the scheme is http / https / mailto / tel (or none) | Escaping does not stop `href="javascript:…"`, and `contact.website` is imported data. Whitespace tricks (`java\tscript:`) are normalised before the check. |
| **Unknown or malformed tags render as empty and are reported** (`warnings`, one per kind+tag); a blank value with no fallback is reported too (`blank_no_fallback`) | The literal `{{contact.nope}}` can never reach a recipient. An unknown tag ignores its fallback — it is a typo, not a blank field. An explicit empty fallback (`{{x\|}}`) means "blank is fine". |
| **Event / link tags have two modes.** `preview` (editor, test email): placeholders such as `[Event name]`. `send`: empty + a `missing_value` warning | Placeholders are right for a preview and catastrophic in a real send. Phases 4 and 6 render in `send` mode and should refuse to send a message whose warnings include `missing_value`, `unknown_tag` or `unsafe_url`. |
| **Subject is flattened to one line** after rendering | A contact field containing CR/LF cannot inject headers. |
| **Extra tags beyond the brief:** `contact.name / state / email / phone / website`, and `contact.custom.<column>` | Real rows have blank `name`/`phone`, and imported CSV columns live in `customFields`; the palette and fallbacks cover them. |
| **Preview is rendered server-side from the editor's unsaved text**, shown in an `<iframe sandbox="">` | One renderer, no client/server drift. The empty sandbox disables scripts, so even a deliberate `{{{raw}}}` cannot execute in the editor. |
| **"Send test to me" mails only the signed-in user's own address**, subject prefixed `[TEST]`, rendered against the contact picked in the preview | The endpoint takes no recipient, so it cannot mail strangers. It sends the editor's current text (no need to save first) through `lib/sending/smtp.ts`. |
| **Saves are compare-and-set on `version`** | Two people editing one template: the second save is refused with a clear message instead of silently overwriting. |
| **Delete-in-use is wired but inert**: `templateUsageCount()` returns 0 until phase 4 | There is no `Campaign` model yet. Phase 4 replaces its body with `prisma.campaign.count({ where: { templateId } })`; delete then refuses automatically (the 409 path and message already exist). |
| **Tests use Node's built-in runner** (`npm test` = `node --import tsx --test`), no new dependency | 18 renderer tests: XSS (script tag, attribute breakout, `javascript:` variants, escaped fallback), fallbacks, text-vs-HTML escaping, unknown/malformed tags, send-mode, IST dates, header injection, Devanagari, no re-scanning. |

### Verified

- **Hindi round trip:** the bilingual starter template stored in MariaDB (all text columns `utf8mb4`) reads back byte-identical, and a `LIKE '%नमस्ते%'` search matches.
- **Real email:** a test mail sent through `smtp.ts` is `multipart/alternative` with `text/plain; charset=utf-8` and `text/html; charset=utf-8` parts; Hindi decodes correctly in subject, HTML and text. The mail host in Settings has no password yet, so this was sent to a **local SMTP sink** (settings pointed at it temporarily, then restored) — the transport, MIME structure and encoding are real, delivery to a real inbox is not proven.
- **Blank organisation:** renders `Dear Team,` / `नमस्ते टीम,` and the subject fallbacks, in preview and in the sent mail.
- **Hostile contact** (`<script>alert(1)</script>` as organisation, `<img onerror>` as city, `javascript:` website): inert in the HTML body of the preview and of the sent mail; the plain-text part carries the literal text, unescaped, as intended.

## 9e. Decisions taken while building phase 4

| Decision | Why |
|---|---|
| **One `dispatchChunk()`, two thin runners** (`scripts/worker.ts`, `/api/cron/dispatch`) | The brief's central constraint. Each runner is ~60 lines of "when do I call it again"; every decision about claiming, throttling, rendering, sending and recording lives in the dispatcher, so VPS and serverless cannot drift. `RUNNER_MODE` stays documentation. |
| **The claim is a single-table `UPDATE … ORDER BY priority, id LIMIT n`**, then `SELECT … WHERE claimed_by = ?` | Atomic on MariaDB 10.4 with no `SKIP LOCKED`. Two runners racing take row locks in the same order, so they serialise instead of deadlocking, and the loser re-evaluates `status = 'PENDING'` against committed rows and walks past what the winner took. `claimed_by` carries a fresh UUID per chunk, so the follow-up SELECT returns exactly that chunk. |
| **Campaign filtering happens via `campaign_id IN (…)`, not a JOIN** | MySQL forbids `ORDER BY … LIMIT` on a multi-table `UPDATE`. The set of `SENDING` campaigns is tiny, so the dispatcher reads it first and passes the ids in. Pausing a campaign drops it out of that list, which is exactly the "stop claiming for that campaign" the plan asks for. |
| **`UTC_TIMESTAMP(3)` in raw SQL, never `NOW()`** | Prisma writes every `DateTime` in UTC; MySQL's `NOW()` answers in the *session* zone. The dev box runs `time_zone = SYSTEM` (IST), so `next_attempt_at <= NOW(3)` was 5½ hours ahead of the stored value and **silently skipped the retry backoff** — a failed message was retried on the very next chunk. Caught by the retry test, not by review. It would have passed unnoticed on a UTC server. (The same pattern is still in phase 2's list-duplication query.) |
| **Pause never releases a claim; the runner holding it does** | Flipping rows back to `PENDING` from the pause action would let a second runner claim a row the first one is about to put on the wire. Instead the dispatcher re-reads the campaign's status before every send and releases its own claim. Measured cost: one indexed query per message. |
| **Live progress is derived from `GROUP BY status`, never from counter columns** | Two runners incrementing a `sentCount` column is exactly where drift comes from. `Campaign.totalRecipients` is stored because it is an immutable fact — the number a human had to type — and everything else is one grouped query. |
| **The whole enqueue is one transaction** | A runner sees a campaign as `SENDING` only once every `Message` row exists, so "half-launched" is not a state that can be observed. 21k rows is ~11 `createMany` statements; the transaction timeout is raised to 180 s. `skipDuplicates` plus the `(campaignId, contactId)` unique key means a retried or double-clicked launch cannot add anyone twice. |
| **`confirmCount` is re-checked against a freshly resolved audience** | The typed count is the successor to `Type "SEND" to proceed`, and typing a number proves it was read. Re-resolving on the server means a preview tab left open while someone unsubscribes cannot authorise the old number — the launch is refused and reports the new one. |
| **One scan serves the preview and the launch** (`lib/sending/audience.ts`) | Same reasoning as phase 2's import: a preview computed by different code than the commit will eventually disagree with it. Every contact lands in exactly one bucket, so the counts sum to the distinct contacts across the lists. |
| **Suppression is re-checked immediately before each send, against the contact's *current* address** | The gap between enqueue and send is the whole point of a queue. Verified: 5 contacts unsubscribed mid-campaign were recorded `SKIPPED` and never reached the SMTP server. |
| **Unknown / malformed / unsafe-URL tags block; "no value yet" tags only warn** | An unknown tag is a typo and is caught once, at launch, against the template's discovered variables. `unsafe_url` depends on contact data, so it is a per-message `FAILED`. `{{event.name}}`, `{{rsvp_url}}` and `{{unsubscribe_url}}` have no value until phases 5–6: those render empty and are listed on the preview screen, where the typed-count confirmation is what accepts them. Hard-blocking them would have made the starter template unlaunchable. |
| **Test mode diverts at send time and records it per message** | `Campaign.isTestMode` is captured at launch so the record says what the send was, and the live `sendTestMode` setting is read again per message, so turning it on mid-campaign diverts the remainder. `Message.email` keeps the real recipient, `Message.divertedTo` records where it actually went, the subject is prefixed `[TEST]`, and `X-InviteFlow-Intended-Recipient` carries the original. |
| **The hour/day budget is re-read before every send, not once per chunk** | Two runners that both read "300 left" would otherwise send 600. Re-reading costs two indexed lookups per message and makes the cap exact — measured: a cap set 20 above the current count let through exactly 20. |
| **`SendCounter` is incremented with `INSERT … ON DUPLICATE KEY UPDATE`** | Prisma's `upsert` is a read-then-write and loses increments under concurrency. |
| **The per-domain-per-minute cap is measured on the address actually being mailed** | It exists to protect the receiving domain, so in test mode that is the test mailbox, not the audience's domains. |
| **`attempts` is *not* incremented by the stale reclaim** | A worker that died may never have reached the SMTP server; charging it an attempt would eventually fail a message that was never tried. |
| **A connection-level SMTP error ends the chunk** | Otherwise every remaining claimed row burns an attempt against a dead socket. Per-recipient refusals (5xx) fail just that message; 4xx retries with exponential backoff (1 min → 5 min → 25 min, capped at 2 h). |
| **`SEND_STALE_CLAIM_MINUTES`** overrides the 10-minute reclaim window from the environment | 10 minutes is the operational value; the env var exists so the reclaim path can be exercised in seconds under test. It is not a user-facing setting. |
| **Only a `DRAFT` campaign is editable** | Once messages are queued, the template and audience are part of the record of what was sent. Editing them would make that record a lie; duplicate instead. |
| **Attachments are uploaded before the campaign exists, then linked** | Keeps creating a campaign one step instead of "save a draft, then attach". A row starts with `campaignId = null` and can only be claimed by the person who uploaded it. They are read into memory once per chunk, not once per email. |
| **Two new settings:** `sendMaxAttempts`, `sendTimezone` | Quiet hours and the rate buckets have to mean the same thing on a VPS in IST and a function running UTC, which they only do if the zone is explicit rather than inherited from the process. |

### Known limits, stated plainly

- **The one window where a message can go out twice** is between the SMTP server accepting it and the `SENT` row being written. The row is written immediately, before the inter-send delay, so the window is a single `UPDATE`; if the process dies inside it, the stale reclaim will send that one message again. Closing it needs a transactional outbox on the SMTP side, which SMTP does not offer.
- **A settings change reaches a running runner within ~60 s** (the `Settings` cache TTL). Observed directly: two workers sent the same campaign with different `sendTestEmails` values for about a minute after the setting changed. Pause/resume/cancel are *not* affected — those are read from the campaign row on every message.
- **The claim is deliberately conservative about chunk size.** It assumes 2 s per send until it has measured one, so a 50 s serverless budget claims ~16 rows at a 1 s delay. Under-claiming costs an extra round trip; over-claiming would leave rows idle until released.
- **`Message.id` is a 32-bit auto-increment** — 2.1 billion messages. Raise it to `BigInt` if that comes into view.
- **Campaign attachments are read fully into memory** per chunk, bounded by the 15 MB document limit.
- **Deleting a campaign deletes its `Message` rows**, and with them the record of what was sent to whom. The UI warns for anything past `DRAFT`.

### Verified

Against a purpose-built local SMTP sink (plain TCP, logs one line per accepted
recipient, so every claim below is checked against the *mail server's* own record and not
only against the database). 200 QA contacts, `example.test` addresses.

| What | Result |
|---|---|
| **200 messages, worker `SIGKILL`ed mid-run, restarted** | At the kill: 29 `SENT`, 25 `CLAIMED` by the dead runner, 146 `PENDING`. The restarted worker reported `reclaimed=25` and drained to **200 `SENT`, 0 `CLAIMED`, 0 rows holding a `claimed_by`, every row `attempts = 1`**. The sink accepted **200 deliveries, 200 distinct recipients, no address and no message id twice**. |
| **Concurrent runners on one campaign** | Four worker processes raced the same campaign (two started deliberately, two left idling from an earlier test — the logs show them claiming 30/30/30/20 with distinct `claimed_by` ids and overlapping id ranges). Result: **200 rows, 200 distinct contacts, `SUM(attempts) = 200`, zero contacts with more than one `SENT` row**, and 200 distinct recipients at the sink. |
| **Pause mid-campaign** | Paused at 12 sent / 13 claimed / 175 pending. The holding runner finished its in-flight sends (16) and released the rest: `CLAIMED → 0`, `PENDING → 184`. **`SENT` then stayed at 16 for 18 s and the sink stayed at 16 lines** — sending genuinely stopped. |
| **Resume** | Continued from 16 and finished at **200 `SENT`, every row `attempts = 1`, 200 distinct recipients at the sink, nothing re-sent**. |
| **`/api/cron/dispatch` without the secret** | `401 {"error":"Unauthorized"}` for: no header, a wrong secret, a correct-prefix-but-truncated secret, and a bare `GET`. The comparison is constant-time and the route returns `503` if `CRON_SECRET` is unset rather than falling open. |
| **`/api/cron/dispatch` with the secret** | `200` in 17 s with `{"stop":"chunk-complete","claimed":16,"sent":16,…}` — bounded by `budgetMs = 50_000` at a 1 s delay. `Authorization: Bearer` (Vercel Cron's form) works too, and `?budgetMs=8000` bounded the same chunk to 2. The queue advanced and the rest stayed `PENDING`. |
| **Hourly cap** | `sendMaxPerHour` set to 20 above the live hour counter: the next chunk claimed exactly `budget 20` (beating its own by-time limit of 29), sent 20, and the following chunk returned `stop=hourly-cap claimed=0 sent=0`. Ledger afterwards: `hour 2026-10-27T08 = 1054` against a cap of `1054` — reached exactly, never exceeded. 164 rows stayed `PENDING`, the campaign stayed `SENDING`, 0 rows `CLAIMED`. |
| **`SendCounter` scopes** | All three populate: `hour 2026-10-27T08`, `day 2026-10-27`, and per-minute rows such as `domain-minute 2026-10-27T08:18\|example.test = 200`. |
| **Unsubscribe during a live campaign** | 5 contacts suppressed after launch, while their rows were `PENDING`: all 5 became `SKIPPED` with `error = 'suppressed'` and `sent_at = NULL`, the runner logged "suppressed since enqueue" 5 times, and **none of the 5 addresses appears in the sink log**. The other 195 went out once each. |
| **Test mode** | 195 recipients, `is_test_mode = 1` captured at launch. The sink received mail **only** for the two test addresses; zero `qa-send-*` addresses. Every row carries `diverted_to`, keeps the real recipient in `email`, subject prefixed `[TEST]`, header `X-InviteFlow-Test-Mode: true` plus `X-InviteFlow-Intended-Recipient`. The `campaign.launch` audit row records `testMode: true` and `confirmedCount: 195`. |
| **Retryable SMTP failure** | Sink configured to answer `450` for 5 addresses. Pass 1: those rows went `PENDING`, `attempts = 1`, `next_attempt_at` ≈ 60 s out — and the campaign stayed `SENDING` rather than completing while they waited. A later chunk retried them, got `450` again, hit `sendMaxAttempts` (temporarily 2) and marked them `FAILED` with the SMTP response text. Final: 190 `SENT`, 5 `FAILED`. |
| **Cancel** | 18 sent, 182 `PENDING` → `SKIPPED` with `error = 'campaign cancelled'`, campaign `CANCELLED`. |
| **Scheduled campaigns** | `SCHEDULED` rows are enqueued at launch and activated by the dispatcher once `scheduledAt` passes (`activated N scheduled campaign(s)` in the log). |
| **Guards** | `/campaigns`, `/campaigns/new`, `/campaigns/[id]`, `/campaigns/[id]/preview` and `/campaigns/[id]/edit` all `307` to sign-in without a session; every campaign API route answers `401 {"error":"Not signed in"}`. Launch/pause/resume/cancel require `campaigns.send`, create/edit `campaigns.write`. |
| **`typecheck`, `lint`, `test`, `build`** | All clean — 18 renderer tests still pass, build compiles with no errors or warnings. |

Not verified by clicking: the campaign screens themselves (create form, preview, typed-count
modal, live view) were exercised through their server functions and API guards, and they
typecheck, lint and build, but the browser walk-through needs an interactive sign-in.

## 9f. Decisions taken while building phase 5

| Decision | Why |
|---|---|
| **Tokens are 24 random bytes (base64url, 32 chars), stored in the database** | Not an HMAC or hash of the address or message id: those can be recomputed, enumerated, or tested against a guess, and an incrementing id is trivially walkable. A random token carries no information at all. The address sits beside the token in `unsubscribe_tokens`; **no URL contains it**. A malformed token never reaches the database (shape check first). `TOKEN_SECRET` is therefore not used by phase 5 — it is reserved for anything in phase 6 that genuinely needs signing. |
| **Two tokens per message: tracking and unsubscribe** | The pixel/click token ends up in image requests, proxies and scanner logs; the unsubscribe token authorises a state change. Separate values keep a leaked pixel URL from being a way to unsubscribe someone. Both are created just before the send and **reused on a retry**, so a resend does not put a second set of URLs in circulation. |
| **The click route redirects only to a `TrackedLink` row** | Resolved as token → message → campaign, then (campaign, slug) → link. The request supplies no URL, no `?url=` is read, and a slug belonging to another campaign resolves to nothing. The stored URL is re-validated as plain `http(s)` at redirect time as well, so even a bad row cannot send someone to `javascript:`. |
| **Link rewriting is a hand-written scanner over `<a href>` only** | Matches the renderer's no-dependency style. It walks attributes in order, so `title="… href=…"` and `data-href` are never mistaken for a link, and `>` inside a quoted attribute does not end the tag. Everything outside the `href` value is copied through byte for byte. Hrefs are entity-decoded before storage (`&amp;` → `&`) and the replacement is re-encoded. Only absolute `http(s)` URLs are tracked — that single rule excludes `mailto:`, `tel:`, `#anchors`, relative paths, `javascript:` and `data:`. The unsubscribe link and anything already under this app's `/u/` or `/api/t/` is left alone. Covered by 10 unit tests (`src/lib/tracking/links.test.ts`, which also covers the tokens). |
| **Only the HTML part is rewritten** | A plain-text link would need a visible, ugly tracking URL and is rarely clicked. The text part keeps the original links and gets the plain unsubscribe URL, so text-only readers are untracked by design. |
| **Same URL twice in one email, or across a campaign, shares one `TrackedLink`** | Deduplicated on `(campaignId, sha256(url))`. Caveat: a URL that embeds a per-recipient merge tag (`?org={{contact.organisation}}`) is a different URL for each recipient, so the per-link table fragments — one row per distinct rendered URL. |
| **`/u/[token]` is a route handler returning HTML, not a React page** | The build showed it prerendered with a streamed shell, so `notFound()` produced a **200** "soft 404" — caught by the acceptance check, fixed before it shipped. A handler sets the status explicitly, works with no JavaScript, carries a nonce-only CSP, `no-store`, `noindex`, `no-referrer` and `X-Frame-Options: DENY`, and has no framework runtime to hydrate. |
| **One click, but the unsubscribe is a POST the page makes, not a side effect of the GET** | Mail-security scanners and link prefetchers fetch every URL in a message; a GET that mutates would opt out people who never clicked. The page POSTs for the recipient as it loads, so a human gets one click, while a client that does not run scripts sees only a button. **Verified:** a plain `GET /u/<token>` leaves the address unsuppressed. Residual risk, stated plainly: a scanner that runs a full headless browser would still fire it — "Resubscribe" on the confirmation page is the recovery. |
| **`List-Unsubscribe` points at `/api/t/u/<token>`, not at the page** | A page and a `POST` handler cannot share a route segment, and RFC 8058 needs a POST target that answers `2xx` unauthenticated. A `GET` there simply redirects to the page. The route is outside the `proxy.ts` matcher, so nothing in it can ask for a session. |
| **Unsubscribe never downgrades, resubscribe never lifts a bounce** | `createMany skipDuplicates` leaves an existing `BOUNCED`/`COMPLAINED`/`MANUAL` row as it was, and resubscribe deletes only `reason = 'UNSUBSCRIBED'`. Pressing "Resubscribe" on an old email must not make a bounced address mailable. |
| **`UnsubscribeToken` outlives its message and contact** | `messageId`/`campaignId` are `SetNull`, and the address is copied in. A recipient clicking an old email after the contact was deleted or the campaign cleaned up must still be able to opt out. |
| **Open pixel never 500s, and abandons a slow database after 1.5 s** | Rule one: an email client must not get an error. An unknown token is the only 404; an internal failure still returns the GIF. `HEAD` is answered but not counted. The count is one atomic `UPDATE … open_count + 1, opened_at = COALESCE(opened_at, UTC_TIMESTAMP(3))` (`UTC_TIMESTAMP`, per the phase 4 lesson), and its affected-row count is how an unknown token is told apart. |
| **Click recording is best-effort once the destination is known** | If the click row cannot be written the person is still redirected. A lookup failure (database down) answers `503` with a retry hint rather than a stack trace. |
| **Test mode tracks, and unsubscribes the *intended* recipient** | The mail is diverted to the tester but its tokens belong to the real contact, so the numbers land on real `Message` rows. That is what lets a test prove the whole path, but it means **clicking Unsubscribe in a test email unsubscribes that real contact**. The stats panel says so on test-mode campaigns. |
| **The numbers are labelled for what they are** | Clicks lead (a person did something); opens are muted and titled "approximate" with the reasons beside them — Apple Mail Privacy Protection inflates them, image blocking deflates them — and the click note admits that link scanners add a few clicks no person made. Rates are of *sent*, and the panel says "sent" is not "delivered" until phase 8. |
| **Preview warns instead of blocks** | A template with no `{{unsubscribe_url}}` (the headers still go out, but there is no visible opt-out) and a `localhost` base URL on a non-test send both raise warnings the typed-count confirmation accepts. The preview sample uses a placeholder unsubscribe URL and does not rewrite links, since tokens exist only at send time. |
| **`List-Unsubscribe-Post` must be inside the DKIM signature** | Gmail checks this. DKIM signing is done by the mail host, not this app — confirm with whoever runs `mail.kumarinfotech.com` that those two headers are in its signed-header list (section 9). |

### Verified (phase 5)

Checked with `scripts/qa/phase5-check.ts` against messages the SMTP sink **actually received**
(`RAW_DIR` makes the sink save each one in full), over real HTTP with no cookies, and then
in the database. 40+ assertions, all passing on the final run:

| Claim | Result |
|---|---|
| **Headers on the wire** | Both `List-Unsubscribe: <…/api/t/u/<token>>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` present on **every** message. |
| **Rewriting** | Three `http(s)` links became `/api/t/c/<token>/<slug>`; `mailto:`, `tel:`, `#top` and the unsubscribe link were untouched; the original destination no longer appears anywhere in the HTML; the URL used twice shared one slug; each message had its own token; the plain-text part kept its links. |
| **Tokens leak nothing** | No URL in the mail contains the address, its percent-encoding, or its base64; tokens are 32 URL-safe characters. |
| **Open** | `GET` the pixel → `200 image/gif`, `no-store`, **135 ms**; `open_count = 1` with `opened_at` set on that `Message` only; a second hit gave `2` and left `opened_at` unchanged; `HEAD` did not count. |
| **Click** | `302` to the stored original (entity-decoded), `clickCount = 1`, one `link_clicks` row pointing at the right message and link; the second link went to its own destination. |
| **Redirect cannot be steered** | Eight attempts — `?url=`, `?redirect=`, `?to=`, an absolute URL or `//host` as the slug, `..%2F` traversal, an absolute URL as the token, an unknown token, an unknown slug, a trailing path segment — none produced a `Location` at the attacker host; the first (extra params on a valid link) still went to the stored URL, the rest `404`. **Another campaign's slug under this campaign's token → 404** (checked directly), and a deliberately poisoned row containing `javascript:` was refused. |
| **Forged / unknown tokens** | Pixel (valid-shape unknown, malformed, `%00`, 5,000 characters), `/u/<token>`, and the one-click `POST` all return a clean `404` with no stack trace. |
| **Unsubscribe** | An unauthenticated one-click `POST` wrote `Suppression(reason = UNSUBSCRIBED)` and returned `200`; a repeat was idempotent. A plain `GET` of the page did **not** suppress. The page masks the address (`q***@example.test`). In a real browser with JavaScript on, opening the link unsubscribed in one step under the CSP with no console errors; **Resubscribe** restored the address and reloading did not re-unsubscribe. |
| **A later campaign skips it** | A second campaign over the same list: preview `eligible = 4, dropped.suppressed = 1`; 4 sent; **the sink log has no mail to the unsubscribed address**. |
| **Resubscribe is narrow** | With the suppression changed to `BOUNCED`, pressing Resubscribe left it `BOUNCED`. |
| **Stats UI** | Rendered in the browser against the real data: 1 unique clicker / 7 clicks across 2 links, opens labelled approximate. |
| **`typecheck`, `lint`, `test`, `build`** | All clean — 28 tests (18 renderer + 10 tracking). |

One real failure was caught on the way: the first run of the check returned **200** for an unknown
`/u/<token>` and for a malformed one. That is the soft-404 above, and is why the page became a
route handler. (A second early run exercised a stale server that predated the change and sent
untracked mail; the QA campaign was discarded and the run repeated on a server confirmed to be
on the new build — noted because a check that passes against the wrong binary proves nothing.)

Not done, stated plainly: **no real mailbox was involved** — nothing was opened in Gmail, Apple
Mail or Outlook, so how those clients treat the pixel, the headers and the image proxy is
documented behaviour, not something measured here. The one-click `POST` was sent by `fetch`,
not by a real provider's servers. Bot/scanner clicks are recorded with the user-agent but
not filtered out.

## 9g. Decisions taken while building phase 6

The first phase with an **unauthenticated write** surface. Everything below is shaped by that.

| Decision | Why |
|---|---|
| **`/rsvp/[token]` is a route handler (GET renders, POST submits), not a React page** | A clean 404 for a bad token is an acceptance criterion, and `cacheComponents` makes that impossible from a page: a prerendered shell commits a 200 before the body runs, so `notFound()` produces a *soft* 404. Measured, not assumed — a page returned **200** for a garbage token, and still 200 after `export const instant = false` (that flag only turns off navigation validation) and again after making an ancestor layout dynamic with `connection()`. The handler returns 404. Same reasoning as the phase-5 unsubscribe page, which is a route handler for the same measured reason. |
| **The public page has no JavaScript at all** | It is a plain `<form method="post">`: choose, fill in, upload a roster, change an answer — all without scripting. The audience is a college office or a club secretary on whatever browser is on the desk. The CSP is `default-src 'none'` with `script-src` absent entirely, so there is no script to subvert even in principle. |
| **One URL, two verbs — there is no `/api/rsvp/[token]`** | §7 originally sketched a separate API route. Two unauthenticated surfaces is strictly worse than one: the page's own `POST` means the token in the path authorises the write in exactly the way it authorises the read, with one set of checks. |
| **No CSRF token, and none is needed** | There is no session and no cookie, so there is no ambient authority for another origin to borrow — the classic CSRF precondition is simply absent. A cross-site `POST` succeeds only if the attacker already holds the token, and with it they could just open the page. What the endpoint does instead: re-validate the token on **every** request, accept no identifier from the body, and set `form-action 'self'`. |
| **The token is 24 random bytes (base64url, 32 chars)**, reusing `lib/tracking/tokens.ts` | 192 bits from the OS CSPRNG, unique (and therefore indexed), never derived from the email, the contact id or anything incrementing. Enumeration is not a threat model at that width, and every miss — malformed, unknown, deleted event — returns the identical 404, so a near miss tells a prober nothing. |
| **`PublicInvitation` is a hand-written shape, not a Prisma row** | The contact id, the lists, the campaign, the other invitees and their answers are absent *by construction* rather than by remembering to omit them. A new column on `Contact` cannot leak into it. The only contact data on the page is the organisation and name that were merged into that invitee's own email. Checked in `phase6-check.ts` against the rendered HTML, not against the code. |
| **Capacity is counted in ACCEPTED invitations, not participants** | One place per invited organisation. A participant count is a *form field* — letting it consume the venue would mean an invitee could type `500` and take the whole event. The headcount is still summed and shown on the dashboard as "participants expected". |
| **The capacity check holds a row lock on the EVENT, and the count is itself a locking read** | "Count, then accept if there is room" is the textbook race, and one transaction is not enough: under REPEATABLE READ each request would still read its own snapshot. So the first statement of every path that can create an `ACCEPTED` row — the public submit and the manual promote — is `SELECT id FROM events WHERE id = ? FOR UPDATE`, in that same order, so they serialise rather than deadlock. **Verified with a negative control**: with the lock removed, 5 simultaneous submissions for a capacity of 1 all came back ACCEPTED; with it, exactly 1 does, across six rounds at capacities 1–4. |
| **The deadline is re-read inside that same transaction** | A form left open while the deadline passed, or a request that spent 20 seconds parsing a 15 MB upload, must not be able to submit. The cheap check before the transaction is a courtesy; the one inside it is the rule. |
| **Answers are validated by looping over the SCHEMA, never over the posted keys** | An extra key in the body is therefore never read, let alone stored — there is no path from `body[k]` to the database for a `k` the event does not declare. Each declared field is then checked for type, length, numeric range and option membership. A stored `formSchema` that no longer parses degrades to an **empty form** (accept/decline only), not to "accept anything". |
| **Rate limits live in their own `rate_limits` table, not in `send_counters`** | Same atomic `INSERT … ON DUPLICATE KEY UPDATE` idiom, but the send ledger is the campaign rate budget and the dispatcher reads every row in its scopes — public-request counters in it would corrupt the send caps. Verified: 5 campaign sends, hundreds of RSVP requests, and `send_counters` still read 5. |
| **A rate-limit failure ALLOWS the request** | It is a guard rail, not an authorisation check — the token is the authorisation. Failing closed would turn a database hiccup into "nobody can RSVP". |
| **`file.size` is checked before the bytes are buffered** | A route handler has no body-size ceiling of its own, so `Buffer.from(await file.arrayBuffer())` first and validate afterwards *is* the denial of service. The size comes from the parsed part header; `uploadDocument()` then applies `FILE_RULES` as the authoritative type/size check. One file per form, 15 MB, and the image types go through `sharp`, which re-encodes and strips EXIF. |
| **The upload happens outside the transaction, and is deleted if it does not commit** | Holding a row lock across a 15 MB write to S3 would serialise every other invitee behind one slow connection. |
| **RSVP uploads reuse the `Attachment` model**, with `rsvpResponseId` instead of `campaignId` | The two columns are mutually exclusive, and `uploadedById` is null because nobody was signed in. That is what keeps an invitee's roster out of `loadCampaignAttachments()` and out of `syncCampaignAttachments()`'s claimable set, with no extra filter to remember. |
| **The invitation is created lazily, by the dispatcher, at send time** | `ensureInvitation()` is idempotent on `(eventId, contactId)` via `createMany({ skipDuplicates })`, so a retried send — or two runners racing on the same recipient — reuses the token that is already in somebody's inbox rather than putting a second live link into circulation. |
| **`/rsvp/` links are excluded from click tracking** | Besides the redirect hop in front of an invitation, that URL is unique *per recipient*: tracking it would write one `TrackedLink` row per invitee, turning a per-campaign lookup table into a copy of the invitation list with every token in it. |
| **Event tags without an event are a launch BLOCKER, not a warning** | Phase 4 listed `{{rsvp_url}}` as an accepted-risk warning because events did not exist yet. Now they do, and a template using it with no event attached sends every recipient an invitation whose "click here" leads nowhere. There is no reading of that which is intentional. |
| **`Campaign.eventId` is `onDelete: Restrict`** | Deleting an event would otherwise void every RSVP link already sitting in an inbox. Deleting an event that has invitations is refused outright, with a message saying to export the responses first. |
| **The form builder writes `teamName` and `participantCount` as reserved keys** | They behave like any other field, but their answers are copied into their own columns on `RsvpResponse` — which is what the dashboard's Team column, the capacity line and the XLSX export read. Their types are fixed in the builder for that reason. |
| **Removing a field from the builder never destroys collected answers** | They stay in the `answers` JSON and surface in an **Other answers** column in the export. Verified by planting a key no field declares and reading it back out of the generated workbook. |
| **The export is ExcelJS's streaming writer over a keyset cursor** | Neither end of the pipe holds more than one page, so a 20k-invitation event does not build the whole workbook in RAM. XLSX rather than CSV because the answers are arbitrary user text: a cell containing a comma, a newline or a leading `=` is a quoting problem in CSV and merely a string here (the CSV exporter in `lib/contacts/export.ts` has to neutralise formulas by hand). |
| **Manual waitlist promotion was added**; automatic promotion was not | Waitlisting with no way out is half a feature. Promotion re-checks capacity under the same lock. It deliberately does **not** email the promoted invitee — an automatic "you're in now" on a list someone is still curating is the wrong default. |
| **The confirmation email is transactional**: not diverted by test mode, not subject to the campaign throttle | The person just submitted a form and is waiting for the answer. It *is* skipped for an address suppressed as `BOUNCED`, `COMPLAINED` or `INVALID` — but not for `UNSUBSCRIBED`, since somebody who opted out of campaigns and then filled in an RSVP form has clearly asked for this one. A failure never fails the submission; the page says the response was saved and the email was not. |
| **The `.ics` is hand-written**, like the merge-tag renderer | The format is small and every value in it comes from user-editable data. The three things a calendar client actually rejects a file for are CRLF endings, TEXT escaping order, and folding at 75 **octets** — the last of which is why a Devanagari event name would break a character-counting implementation. `METHOD:PUBLISH`, not `REQUEST`: the RSVP already happened on the web page, so this is a save-the-date, not an iTIP meeting request expecting replies. `UID` is stable per invitation, so a changed answer updates the calendar entry instead of adding a second one. |
| **The audit row for a submission records counts, never the answers** | The audit log is browsable by any admin, and an answer may be a phone number or a dietary requirement. |

### Verified (phase 6)

Against a production build on a port confirmed to be running it, with the SMTP sink from
phase 4 and a scripted harness (`scripts/qa/phase6-{setup,check,teardown}.ts`).

- **End to end**: event created in the UI → attached to a campaign → launched → dispatched →
  the sink's saved message carries `{{rsvp_url}}` resolved to that recipient's own
  `/rsvp/<32 chars>` (and *not* wrapped in a click-tracking redirect, while the ordinary link
  in the same mail *is*) → the link opened in a browser, prefilled with the invitee's
  organisation → accepted with a 3-row CSV roster → the row, the answers and the file link
  appear on the responses dashboard.
- **404s**: garbage, a well-formed unknown token, a path-traversal attempt and a one-character
  token all return a clean **404**, on GET and on POST, with identical bodies.
- **Exposure**: the rendered HTML of one invitee's page contains their own organisation and
  no contact id, no other invitee's organisation or token, no email address and no campaign id.
  Headers: `no-store`, `noindex`, `no-referrer`, `nosniff`, `DENY`, `default-src 'none'`.
- **Capacity under concurrency**: 5 simultaneous submissions, repeated at capacities 1, 1, 2, 3,
  1 and 4 — exactly the capacity accepted each time, the rest `WAITLISTED`, none lost. With the
  event-row lock removed as a negative control, every round oversubscribed (5 ACCEPTED against
  a capacity of 1), so the test can fail.
- **Validation**: a missing required field, an out-of-range number, a non-numeric number and an
  invalid choice are each rejected field by field; a submission carrying `isAdmin`, `status` and
  `capacity` succeeds and stores none of them.
- **Changing a response**: accept → decline → accept leaves exactly one `RsvpResponse` row.
- **Deadline**: past it the page renders read-only with no submit button, and a POST is refused
  **409** with nothing written.
- **Rate limiting**: the 11th POST on one token in the window returns **429** with
  `Retry-After`; `send_counters` is untouched by any of it.
- **Promotion**: refused with "The event is full (4 of 4)" while at capacity; succeeds once the
  capacity is raised.
- **The `.ics`**: parsed by the reference `icalendar` library — `METHOD:PUBLISH`, correct
  `DTSTART`/`DTEND`, `LOCATION` with its comma unescaped back correctly, `DESCRIPTION` with its
  newline, a `VALARM` at −P1D, every line CRLF-terminated and ≤ 75 octets including the folded
  `DESCRIPTION`. **Not done: it was not opened in Gmail, Outlook or Apple Calendar** — this is
  RFC conformance measured by a strict parser, not client behaviour observed in the wild.
- **The XLSX**: opened with `openpyxl` — one row per invitation, a column per schema field, the
  uploaded filename in its own field's column, and a planted answer whose field no longer exists
  surfacing under **Other answers**.
- `npm run typecheck`, `npm run lint`, `npm run build` and `npm test` (53 tests, up from 28:
  10 new `.ics` tests and 15 new form-schema tests) all clean.

### Known gaps / things to decide (phase 6)

- **No automatic waitlist promotion.** When an accepted invitee declines, their place is freed
  but nobody is moved into it. Promotion is a manual button on the dashboard, and the promoted
  invitee is not emailed.
- **RSVP uploads are web-reachable under the `local` provider**, exactly as import files are
  (§9c). `public/uploads/documents/rsvp/` is served statically by Next; the filename carries a
  timestamp and a random suffix, but a URL is not an access control — and this file was chosen
  by a stranger. Before this goes public, move it outside `public/` behind an authenticated
  route, or use `s3`/`mediahost` with a private bucket. This matters more than it did for
  imports: the uploader is not a signed-in user.
- **No virus scanning on invitee uploads.** The type and size are enforced and images are
  re-encoded through `sharp`, but a PDF or DOCX is stored as received. Whoever downloads one
  from the dashboard is opening a file a stranger sent.
- **The rate-limit windows are fixed, not sliding**, so a burst straddling a boundary can see
  up to 2× the limit. At 10 submissions per token per 10 minutes that does not matter.
- **Capacity is per event, not per campaign**, and counts invitations rather than participants.
  An event whose real constraint is headcount needs a different rule.
- **One file upload per form.** Enough for the roster case; more than one multiplies a risk
  taken for no benefit yet.
- **The dev database moved.** Phases 0–5 were measured against MariaDB 10.4 on port 3306; that
  instance was not running, so phase 6 was built and verified against the XAMPP MariaDB 11.8 on
  **port 3307** (`DATABASE_URL` in `.env`). Nothing in the code depends on either version — the
  queue still avoids `SKIP LOCKED` per §9e — but the phase 2 timings were taken on the older
  box and were not re-measured.

## 9h. Decisions taken while building phase 7

The failure mode this phase exists to prevent is emailing someone five times, so every
decision below is about *not* doing that. Verified by `scripts/qa/phase7-check.ts` against
the real dispatcher and a local SMTP sink (see the end of this section).

| Decision | Why |
|---|---|
| **The evaluator only enqueues.** `runSequences()` inserts `Message` rows and advances state; the phase 4 dispatcher sends, paces, honours quiet hours/throttle and re-checks suppression at send time. | One sender, one set of limits. Two runners call it: `scripts/worker.ts` (every `SEQUENCE_INTERVAL_MS`, default 60 s, *before* each dispatch chunk) and `/api/cron/sequences` (same `CRON_SECRET` check, extracted to `lib/cron-auth.ts`). |
| **Idempotency = row lock + same-transaction advance.** Per enrolment: `SELECT … FOR UPDATE` re-checking `ACTIVE AND next_run_at <= ?`, decide from fresh state, insert the Message, advance `currentStep`/`nextRunAt` (or stop), commit. | A second evaluator waits on the lock, then finds the first one's advance and does nothing. No instant exists where the message is queued but the step has not moved. |
| **Transaction is `READ COMMITTED`.** | Found by the first test run: at MariaDB's default `REPEATABLE READ` the Message insert failed with error 1020 ("record has changed since last read") once the dispatcher touched the table. Under a row lock every statement should see the latest committed state anyway. |
| **Each step sends through a hidden follow-up `Campaign`** (`isFollowUp`, one per step, created lazily, kept in sync with the step's template/event/sender). | `Message` is unique on `(campaignId, contactId)` and only campaign messages are claimed. This gives the *database* a second backstop against a double enqueue, and the dispatcher needs no changes beyond one line: it never marks a follow-up campaign `COMPLETED`. Hidden from `/campaigns`. |
| **One enrolment per (sequence, contact), ever** — unique key, no partial index. | MySQL has no partial unique indexes, so "never two *active* enrolments" is enforced by making a second row of any kind impossible. Cost: a contact who finished a sequence cannot be re-enrolled in it; make a new sequence. Enrolling a list twice adds nobody the second time. |
| **Auto-enrolment is driven from `Message` rows**, not a hook in the dispatcher: every `SENT`, non-diverted message of the sequence's campaign sent *since the sequence was created*, with step 1's offset measured from that message's real `sentAt`. | Idempotent (the unique key swallows a repeat), no change to the sender, and switching a sequence on next month never reminds people about last month's campaign. Test-mode diversions are excluded: the real contact received nothing. |
| **Offsets count from when the previous mail was *sent*.** `nextRunAt` is only a lower bound; the decision re-checks `sentAt + offsetDays`. | A reminder "3 days later" must not arrive 3 days after the queue entry when the throttle held the original back for two. |
| **One follow-up in flight per enrolment.** While the previous follow-up is `PENDING`/`CLAIMED` the enrolment is deferred 5 minutes. | A throttle backlog must not let step 2 queue behind step 1 and arrive in the same hour. Side effect to know: a 0-day step 2 runs ≥ 5 min after step 1 is *sent*, not instantly. |
| **Condition false ⇒ the step is *skipped*, not the sequence stopped.** | A later `ALWAYS` step may still apply. `NO_OPEN`/`NO_CLICK` look at the whole thread (source campaign + earlier follow-ups). `NO_RSVP` with no event to check is skipped: a reminder that cannot tell whether it is needed is not sent. |
| **Stop checks happen twice at enqueue time, and again at send time.** (1) Two set-based `UPDATE … JOIN` sweeps at the start of every run stop any active enrolment whose contact is suppressed or whose invitation is answered — for *all* sequences, switched on or not; (2) `decide()` re-checks under the row lock immediately before inserting; (3) the dispatcher re-checks suppression before each SMTP send. | Each layer was exercised separately in the QA run: an unsubscribe *after* enqueue was `SKIPPED: suppressed` by the dispatcher; one *before* the next step was `STOPPED / UNSUBSCRIBED` by the evaluator. |
| **Stop reasons:** `UNSUBSCRIBED`, `SUPPRESSED`, `BOUNCED`, `DELIVERY_FAILED`, `RSVP`, `FINISHED`, `MAX_FOLLOWUPS`, `CONTACT_UNAVAILABLE`, `MANUAL`. | `BOUNCED` is the suppression reason, so phase 8's IMAP poller needs no change here. `DELIVERY_FAILED` = the last follow-up failed permanently or ran out of retries; sending the next one into the same address is how a mailbox gets flagged. |
| **Hard ceilings** in validation *and* the evaluator: ≤ 5 steps, `maxFollowUps` ≤ 5, offset ≤ 90 days. | The form is not the only way to POST a sequence. |
| **A sequence is created OFF; steps and scope are editable only while off; pausing also pauses its step campaigns.** | Editing under live enrolments moves people to different steps. Pausing stops *already queued* follow-ups from leaving too (the dispatcher re-reads campaign status before each send). Switching on and enrolling need `campaigns.send`. |
| **Follow-ups use priority 50** (the dispatcher claims lower first). | Reminders are time-sensitive and few; the column was reserved for this in phase 4. |

**Verified** (`npx tsx scripts/qa/phase7-check.ts`, 19 assertions, real dispatcher + SMTP sink):
a 2-step 0-day sequence enqueued step 1 for all 6, a second run immediately after enqueued **0**
(follow-up messages 6→6, `max_per_contact = 1`), then step 2 went to exactly the 4 non-openers
(2 skipped, opened through the real tracking path) and the sink saw the openers 2 times and
everyone else 3; enrolling a list twice and a direct duplicate insert were both refused; an
unsubscribe mid-sequence recorded `STOPPED / UNSUBSCRIBED` for both unsubscribers; an accepted RSVP
recorded `STOPPED / RSVP`; `maxFollowUps = 1` on a 3-step sequence gave exactly one mail each and
`MAX_FOLLOWUPS`; three evaluators racing enqueued 6 messages, not 18. **Negative control:** with
`FOR UPDATE` removed, the same race enqueued 11 and the check failed — so the test can fail.

**Known limits.**
- The send-time duplicate window from §9e still applies (a worker dying between SMTP accept and the
  DB write can resend one message); sequences neither widen nor close it.
- `NO_OPEN` inherits §9f: Apple Mail Privacy Protection marks everyone as an opener, so a `NO_OPEN`
  step under-sends to those recipients. Prefer `NO_CLICK` / `NO_RSVP` for anything that matters.
- Deferred enrolments are re-examined every 5 minutes while their previous mail is queued; a
  multi-hour throttle backlog of 10,000 enrolments costs ~10,000 cheap transactions per 5 minutes.
- Resuming a sequence paused for days makes every overdue step due at once (the dispatcher still
  paces them). "Stop on reply" needs the IMAP poller — phase 8.
- Not tested against a real mailbox, and the cron route was exercised with `curl` (auth, 200 body)
  but not from an actual Vercel cron.

---

## 9i. Decisions taken while building phase 8

The phase exists to close two gaps: nobody could see how a campaign had done, and nothing
knew when an address had died. The second is the dangerous one — **getting a bounce
classification backwards silently destroys a contact list** — so most of what follows is
about refusing to act rather than about acting.

### Bounce correlation: a signed Message-ID, not VERP

| Decision | Why |
|---|---|
| **Correlation rides on a custom `Message-ID`**, `if1.<messageId>.<hmac12>@<domain>`, set by the dispatcher before the send and stored on the row. | It needs nothing from the mail server. RFC 3464 requires a DSN to return the original headers, and the servers that do not still usually quote them in the prose — `lib/bounces/parse.ts` looks in `message/rfc822-headers`, `message/rfc822`, and finally the plain text. |
| **VERP was tested against the real server and refused.** `scripts/qa/phase8-verp-probe.ts` sent with `MAIL FROM: <bounce+probe-12345@batchly.kumarinfotech.com>` and got **`550-Verification failed … No Such User Here / 550 Sender verify failed`**. | This is evidence, not an assumption about shared hosting. VERP would be the better mechanism — the DSN is *addressed* to a unique mailbox, so nothing has to be parsed — but it needs the account to be allowed a foreign envelope sender *and* `bounce+*@domain` routed to a mailbox. The first is refused outright here; the second would be a mail-admin ticket. If that ever changes, VERP drops in beside the Message-ID: nothing downstream knows which produced the id. |
| **The id carries an HMAC** over the message id, keyed with `TOKEN_SECRET` (falling back to `NEXTAUTH_SECRET`). | The sending mailbox is a public address. Without this, "a DSN arrived naming X" would be enough to suppress X, and the suppression list would be a stranger's write surface — 500 forged reports and the campaign list is gone. The real authority is the database lookup, which a forged id cannot satisfy; the tag means an id can also be rejected before any query is made. |
| **The id is written before the send and reused on a retry.** | Same reasoning as the phase 5 tracking tokens: a mail that is accepted but whose `SENT` write is lost must still be correlatable, and a resend must not put a second id into circulation. |

### What may suppress an address, and what may not

| Match | What it proves | May suppress |
|---|---|---|
| `MESSAGE_ID` | the quoted Message-ID carried a valid HMAC and resolves to a row in `messages` | **yes** |
| `HEADER_ID` | the quoted `X-InviteFlow-Message` id resolves to a `SENT` message **whose recipient is the address the report says failed** | **yes** |
| `RECIPIENT` | only the address matched a recent send — exactly what a forger can produce | **no** |
| `NONE` | nothing | **no** |

| Decision | Why |
|---|---|
| **A weak match is recorded, surfaced in the UI as "needs review", and never acted on.** | Recording it means a genuine bounce from a server that quotes nothing is still visible to a human; not acting on it means a forged report is inert. `/reports` says how many there are and links to the suppression screen. |
| **A test-mode send never suppresses, whatever the match.** | The mail went to the tester. A failure says nothing about the real contact, and suppressing the tester's own address would break the next test. |
| **For a forwarding alias, the address *we mailed* is suppressed**, not the forwarding target the report names. | `alias@x` forwarding to a dead `target@y` bounces under `target@y`. The address on the contact list — and the one that must stop being mailed — is `alias@x`. The report's own recipient is kept in the diagnostic. |

### Classification: everything ambiguous resolves to SOFT

| Decision | Why |
|---|---|
| **Only a 5.x.x that says the *address* is wrong is HARD.** Either a recognised "no such user" phrase, or the 5.1.x subclass (excluding the generic 5.1.0). | The two mistakes are not symmetrical. A soft bounce called hard suppresses a reachable contact forever and silently; a hard bounce called soft costs a little sender reputation. |
| **The whole 5.7.x subclass is SOFT**, along with 5.2.2 (full), 5.2.3/5.3.4 (too large), 5.3.1, 5.4.5, 5.5.3. | 5.7.x is "policy rejection" — the receiver did not like *us*. A list that auto-suppresses on 5.7.1 deletes itself the first time a provider starts blocking the sending domain, which is exactly when the addresses are still good and the sender is not. |
| **Text beats code.** A soft phrase (full, over quota, greylisted, rate limited, blocked, spam, policy) overrides a 5.x.x. | `552 5.2.2 Mailbox full` is a full mailbox, not a dead address, whatever RFC 3463 calls permanent. |
| **`Action: delayed` is SOFT regardless of everything else.** | The report itself says it has not given up. |
| **Prose with no status code anywhere is never HARD.** | "The user does not exist" in a message carrying no code is not enough to delete an address over. |
| **Soft bounces suppress only on repetition**: `bounceSoftThreshold` (default 4) inside `bounceSoftWindowDays` (default 14), counted from the `bounces` rows. Threshold floor is 2. | A threshold of 1 would make every temporary failure permanent. The window means an address that failed during one bad week is not suppressed a year later. |
| **An out-of-office is never a bounce** — but the auto-reply check runs **after** the delivery-status check. | Postfix and Exim both put `Auto-Submitted: auto-replied` on their DSNs. Checking auto-replies first would discard the most common bounce on the internet. Found while writing the tests. |

### Parsing

| Decision | Why |
|---|---|
| **`lib/bounces/mime.ts` is hand-written, because `mailparser` silently drops `message/delivery-status`.** Verified before writing it: a real-shaped Postfix DSN parsed to one attachment, the human text, and no trace of the delivery-status block anywhere. | That block is the entire machine-readable content of a bounce — recipient, Action, Status. A parser built on mailparser alone would be guessing from prose. mailparser is still used for the one job it is good at: decoding the top-level headers. |
| **Four branches, in order: DSN → ARF → auto-reply → scrape the text.** A message that is not a report at all is left completely alone — not recorded, not moved, not flagged. | The mailbox is also a human's. |
| **The scraper needs an address *and* a code.** Its second pass (one address anywhere, enhanced status anywhere) exists only because Exchange puts them four lines apart, and that pass requires a dotted `5.1.10`-style status, never a bare three-digit number. | Prose is full of numbers that look like reply codes. The corpus contains a human reply saying "call me on 550 5551234" precisely to catch a scraper that would hard-bounce a live contact over a phone number. |
| **Header lines that cannot name a recipient are stripped before scraping** (`Message-ID`, `References`, `From`, `X-*` …). | A quoted `Message-ID: <if1.4246.AbCd@domain>` is address-shaped, and counting it as a second candidate recipient made an otherwise unambiguous Exchange NDR ambiguous. Found by a failing test. |

### The poller

| Decision | Why |
|---|---|
| **The cursor is (UIDVALIDITY, UID), not UID.** A changed UIDVALIDITY resets it and logs loudly. | IMAP UIDs are only meaningful inside a generation. After a folder rebuild, a stored UID either re-reads everything or — far worse — is higher than anything that now exists and skips every new message **forever**. |
| **Idempotency is a fingerprint**: sha256 of (the report's own Message-ID, or uidvalidity:uid) plus the failed recipient. | One report naming three recipients must make three rows; re-reading the folder must make none. A cheap `findUnique` runs first so the routine duplicate path does not log a constraint violation at error level. |
| **`BODY.PEEK`** (imapflow's default — checked in its source, not assumed), **nothing is ever deleted**, and moving processed reports is opt-in and failure-tolerant. | The poller shares a mailbox with a person, and must not mark their mail read. The UID cursor is what prevents re-reading; moving is tidiness, not correctness. |
| **One transaction per recorded bounce**: the row claims the fingerprint, the suppression is written and the message is stamped, together. | A crash between them would leave a fingerprint claimed with no suppression behind it, and the re-poll would skip it as a duplicate — a hard bounce silently lost. |
| **`messages.status` stays `SENT` on a bounce**; `bounced_at` and `bounce_type` are new columns. | The mail genuinely was accepted by the server. Rewriting the status would make the queue's own progress figures disagree with themselves. "Delivered" is `SENT` minus bounced. |
| **Three loops in one worker** — dispatch, sequences, bounces — and a third cron route with the same `CRON_SECRET` check. Bounce polling defaults to every 5 minutes. | The same dual-runner pattern as everything else. A bounce arrives minutes to hours after a send, so polling faster only adds IMAP logins. An unreachable IMAP server never stops sending. |

### Reports

| Decision | Why |
|---|---|
| **Rates are built from bounced *messages*, not bounce *reports*.** | Caught by looking at the rendered page: one address that soft-bounced four times made "delivered" read 5 of 13 when it should have read 9. A retrying server sends several reports about one message. Both numbers are shown, labelled as what they are. |
| **Test-mode sends are excluded from every figure**, with the excluded count stated. | A 200-recipient dry run would otherwise look like a campaign with a 100% open rate. |
| **Time buckets: SQL aggregates into 15-minute UTC buckets; JS folds them into local days, hours and weekdays with the same `zonedParts` the throttle uses.** | Every real IANA offset is a whole multiple of 15 minutes (India +5:30, Nepal +5:45), so a bucket never straddles a local hour — and DST stays correct, which `DATE_ADD(sent_at, INTERVAL <offset> MINUTE)` does not. A year is about 35,000 buckets, a cheap GROUP BY. |
| **Charts are hand-written inline SVG, server-rendered, no library.** Counts are bars; rates are text. Slots below 30 sends are drawn pale and left unrated. | A rate drawn as a tall bar off a small sample is the commonest way a chart lies. The send-times histogram is mostly a picture of the throttle and the quiet-hours window, and is captioned to say exactly that. |
| **Opens and clicks are deliberately absent from the sends-over-time chart.** | They arrive over the days *after* a send, so plotting them against the send date draws a relationship that is not there. They are in the table and the export. |
| **The bounce poller's own state is at the top of the screen**, above the numbers. | A zero bounce count means three different things — nothing bounced, nothing has been read, or no poller exists — and they are not interchangeable. The banner says which. |
| **The XLSX leads with a caveats sheet**, and the CSV carries the same text as comment lines. | A spreadsheet forwarded to someone else arrives without the screen's footnotes, and its open rate gets quoted as fact. |

### Deployment

| Decision | Why |
|---|---|
| **One Dockerfile, four targets** (`deps` → `builder` → `web` / `worker` / `migrate`). | The web app and the worker share a database queue and claim each other's rows; they must never be different builds of `dispatcher.ts`. Image size is the lesser concern, which is why the worker image keeps the full dependency tree and runs `scripts/worker.ts` through `tsx`. |
| **`migrate` is a one-shot, and both long-running services wait on `service_completed_successfully`.** | Neither ever runs against a schema it was not built for. A failed migration leaves the stack down, which is the correct outcome. |
| **`restart: unless-stopped` + `stop_grace_period: 40s` on the worker.** | The restart is the supervision the brief asked for, and it is safe because the queue is claim-based. The grace period is what lets SIGTERM finish the in-flight message and release the rest of the claim, instead of waiting out the stale-claim window on the next boot. |
| **Exactly one worker.** | A second is *safe* (phase 4 proved four racing runners) but shares the same hourly cap, so it does not send faster. Scale the throttle, not the worker. |
| **`vercel.json` ships per-minute schedules and will FAIL to deploy on Hobby.** | Verified against Vercel's own documentation (page updated 2026-07-15): **Hobby — 100 jobs per project, minimum interval once per day, per-hour precision (±59 min); Pro and Enterprise — once per minute, per-minute precision.** One daily invocation sends a 50-second chunk, which at the default 10s delay is five emails a day; a 10,000-recipient campaign would take five years. A loud deploy-time failure is better than that running silently. The documented alternatives are an external pinger on any plan, or the VPS worker. |

### Verified

**Unit** — `npm test`: **110 tests, all passing**. Of those, 17 classifier tests (including
a sweep asserting that no combination of a 4.x.x code, a delayed action or an empty
diagnostic can ever reach HARD) and 26 parser/MIME tests over a 15-message corpus in
`src/lib/bounces/fixtures.ts`.

**End to end** — `npx tsx scripts/qa/phase8-check.ts`: **42 assertions, all passing**.
Real in that run: the dispatcher (so the Message-IDs under test are the ones a campaign
actually sets), the **real IMAP server** (every report is `APPEND`ed to a folder on
`mail.kumarinfotech.com` and read back by the poller over IMAP, UID cursor and all), and
the database. Outbound SMTP goes to the local sink, so no mail leaves the machine.

| Claim | Result |
|---|---|
| A hard bounce suppresses the address | Appended a 5.1.1 DSN quoting message #194's real Message-ID. Correlated `MESSAGE_ID`, classified `HARD`, linked to the right message *and* campaign, address on the suppression list as `BOUNCED`, message stamped `bounced_at` / `bounce_type` with `status` still `SENT`. |
| **and a later campaign skips it** | A second campaign over the same list previewed **4 eligible, not 5**, enqueued 4, and the bounced address **never entered the queue at all**. |
| Soft bounces count, and suppress only on repetition | Four separate 4.2.2 reports for one address: rows 1–3 recorded with `soft_count` 1, 2, 3 and the address still mailable; row 4 reached the threshold and suppressed. All four `SOFT`, exactly one `suppressed`. |
| A forged report cannot suppress | A DSN identical in shape to the one that *did* suppress, naming a real contact, differing only in a wrong HMAC tag: recorded, matched `RECIPIENT`, `suppressed = false`, address still mailable. The controlled comparison is the point — same pipeline, same shape, one suppresses and one does not. |
| A weak match is inert | A hard 5.1.1 with no quoted original: classified `HARD` on its own merits, matched `RECIPIENT`, not suppressed, and the reason recorded on the row. |
| An out-of-office is not a bounce | Counted as an auto-reply; 0 hard, 0 soft, 0 suppressed. |
| Re-reading records nothing twice | Second pass `nothing-new`; then the cursor was forced back to 0 and the same messages re-read — 8 duplicates detected, **0 new rows**. |
| A renumbered folder resets rather than skips | `uidValidity` forced to a wrong value: `CURSOR-RESET` logged, all 8 messages re-examined, 8 duplicates, 0 new rows. |

**Reports** — rendered in a browser against that data, and the three export endpoints
answered `200`: CSV (campaigns and bounces, each with the caveat block as comment lines)
and XLSX, which was read back with ExcelJS and has six sheets — the cover sheet of
caveats plus campaigns, daily, bounces, events and send times.

**Live, against real mail servers — INCOMPLETE, and should not be claimed otherwise.**
`scripts/qa/phase8-setup.ts --send` mailed four genuinely dead addresses at **gmail.com,
outlook.com, yahoo.com and a no-MX subdomain** at 21:58 IST on 27 Oct 2026, each with its
Message-ID recorded. A fifth (to the sending domain itself) timed out at RCPT and stayed
`PENDING` for retry. **More than two hours later the mailbox was still empty**, across all
seven IMAP folders — so the relay is queuing and retrying rather than bouncing, and no
report has come back yet. Consequences, stated plainly:

- **No claim is made that any fixture matches live output from Google, Microsoft or
  Yahoo.** The fixtures are hand-written and the file says so at the top. The *structural*
  claims (where Postfix puts the Diagnostic-Code, that Exchange separates the address from
  the code, that qmail writes `(#5.1.1)`) are the confident ones; the exact wording is not.
- `scripts/qa/phase8-watch.sh` polls on a timer, and
  `scripts/qa/phase8-check.ts --live-only --save` prints the parser's verdict on every
  message in the real INBOX and saves the sources as fixtures. Run it once the reports
  arrive and update this section with what was caught and what was missed.
- What the live run *did* prove: the poller authenticates against the real server, lists
  its folders, selects INBOX, fetches and parses messages, advances its cursor, and
  correctly declined to treat the one message in there (a cPanel configuration notice) as
  a delivery report.

**`docker compose up` — NOT RUN.** Docker is not installed on this machine and installing
it needs `sudo`, which was refused in this session. What *was* checked: the compose file
is valid YAML and its merge anchors resolve (all three app services receive the overridden
`DATABASE_URL` and `TZ`); the start-order graph is `db healthy → migrate exited 0 → web +
worker`; `output: 'standalone'` is on and `next build` produces `.next/standalone/server.js`
with a 118 MB pruned `node_modules`, which is what the `web` target copies; and the
healthcheck expression was run against the live dev server and returned 401 as designed —
its first form used `curl -f`, which treats that 401 as a failure and would have reported
every healthy container as unhealthy, and that was fixed. **The image build and the stack
coming up from scratch remain unverified.**

**Also found while building this phase**

- **`sendQuietHours` could not be switched off from the admin UI.** Its help text said
  "Blank disables", but a blank DB value falls back to the env var by design
  (DB > env > default), so clearing the field silently re-enabled `SEND_QUIET_HOURS` from
  `.env`. The QA run hit it as `stop=quiet-hours`. The help text now says to enter `off`,
  which any non-range value already did. The resolution order was deliberately left
  alone — changing it would affect every setting in the app.

**Known limits.**

- Bounce figures are a floor, never a count: a report can arrive days after a send, and
  all of it depends on the poller having run. The UI says so in three places.
- Correlation depends on `TOKEN_SECRET` (or `NEXTAUTH_SECRET`) staying stable. Rotating it
  orphans the bounces of mail already in flight — they fall back to weak matches, which do
  not suppress. The runbook says this under backups.
- `HEADER_ID` is a strong-enough match by judgement, not by proof: the id is a plain
  integer, and the defence is that an attacker would need to know both it and the exact
  recipient of that message. `MESSAGE_ID` is the one that is genuinely unforgeable.
- The ARF branch records a complaint but does not suppress on it. A spam complaint
  arguably should; it is deliberately left to a human until there is a real feedback loop
  to test against.
- "Best send times" is observational, not an experiment, and cannot be anything else
  without deliberately randomising send times.
- Reports are not paginated: the campaign table takes the 50 most recent campaigns in the
  window and the event table the 25 most recent.

---

## 9j. Decisions taken while building phase 9 (WhatsApp)

The brief was "it is mail only; I have the Meta WhatsApp API — add a WhatsApp marketing
module". The four choices that shaped everything else were taken up front: a **parallel
module** rather than a channel column, the **full send pipeline** rather than one-off
sends, **+91** as the default country code, and **template creation** at Meta as well as
template sync.

WhatsApp is not email with a different transport, and most of what follows is the
consequences of three facts about it:

1. **You cannot write the message.** A marketing message must use a template Meta has
   approved, addressed by `(name, language)`, with **positional** parameters `{{1}}…{{n}}`.
   Meta renders the copy from its own store; the app sends only the parameters.
2. **Every message is billed and lands on a phone.** There is no "it went to spam, no
   harm done". Messaging somebody who replied STOP is what gets a number's quality rating
   cut, its tier reduced, and eventually the account restricted.
3. **Nothing is delivered synchronously.** The API answers with a `wamid` meaning
   *accepted*. Delivered, read and failed all arrive later, over a webhook, out of order,
   and more than once.

### Why separate `wa_*` tables and not a `channel` column

| Decision | Why |
|---|---|
| **New `WaTemplate` / `WaCampaign` / `WaMessage` / `WaStatusEvent` / `WaOptOut` / `WaInboundMessage` tables, and a `lib/whatsapp` dispatcher mirroring `lib/sending`.** | The email queue's invariants — `@@unique([campaignId, contactId])`, the claim-based `UPDATE … LIMIT n`, the suppression join — are the most load-bearing code in the app and they are correct. A `channel` column would have put every WhatsApp-shaped exception (a `wamid` instead of a Message-ID, four delivery states instead of two, a phone instead of an address, a template that cannot be edited) inside those queries. The duplication is real and deliberate: two ~600-line dispatchers that each stay simple, rather than one that is conditional throughout. |
| **`Contact`, `ContactList`, `SendCounter`, `AuditLog` and RBAC are shared.** | A contact is a person, not a channel, and the whole point of a parallel module is that the same list can be invited by email and by WhatsApp. The send counters share one table with distinct scopes (`wa-hour`, `wa-day`), so the rate-limit ledger reads the same way for both channels. |
| **`Contact.phoneE164` is a new column, derived on every write path, and is NOT unique.** | Normalisation has to happen once, at write time, or the audience query cannot use an index — matching "+91 98765 43210" against an opt-out list at send time is not something to do in SQL per row. It is not unique because two family members genuinely share a number, and a unique index would make a CSV import fail on real data. Derived in `createContact`, `updateContact` and `runImport`, with `scripts/backfill-phones.ts` for rows that predate the column. |
| **`normalisePhone` returns `null` rather than a guess.** | A number it cannot parse is dropped from the audience and shown on the preview as "no usable mobile number". The alternative — assuming a 9-digit number is Indian and prefixing 91 — sends a real, billed message to a stranger. `COUNTRY_RULES` encodes the length and leading-digit rules for 91, 1, 971 and 44; everything else must arrive already in E.164. |

### The parameter mapping, which is the module's real work

A WhatsApp template's copy belongs to Meta. What InviteFlow contributes is the answer to
"what goes in `{{1}}`?" — stored as `WaTemplate.paramMap`, an ordered array of merge
expressions in the **same vocabulary the email templates use**, so one contact record
drives both channels and there is one lookup implementation, not two. The positional
parameters are rendered by wrapping each expression in `{{ }}` and calling the existing
`lib/templates/render.ts` in text mode.

| Decision | Why |
|---|---|
| **A sync never overwrites `paramMap`.** It resizes it when the placeholder count changed at Meta and reports that as `remapped`. | The mapping is the only part of a template this app owns. A sync that reset it would silently un-personalise a campaign, and the sync runs on a button anybody with `whatsapp.write` can press. |
| **An empty parameter is treated as a hard error everywhere.** The preview quantifies it per field (`blankRisks`: "412 of 3,100 contacts have no city"), the dispatcher marks the row `FAILED` without calling the API, and the editor warns on any expression with no `\| fallback`. | Meta's error 132000 rejects an empty parameter outright. Without a fallback, `contact.name` is not "a slightly worse message" — it is a message that does not send, for every contact whose name is blank. This is knowable before launch rather than at 2,000 messages in, so it is checked before launch. |
| **`sanitiseParam` collapses every whitespace run to one space and caps the length.** | Newlines, tabs and four consecutive spaces are rejected by the API, and a pasted spreadsheet cell is full of all three. |
| **A quoted expression is a literal.** | `"everyone"` in a paramMap is a constant for every recipient. It avoids a second column in the schema for "is this a tag or a value", and a literal is never blank and never an unknown tag. |
| **Copy is locked in the editor once Meta has the template.** | Editing it locally after approval would make the screen disagree with what recipients actually receive. The mapping stays editable; changing wording means a new template. |

### Delivery receipts: idempotent by construction

| Decision | Why |
|---|---|
| **`WaStatusEvent` is `@@unique([wamid, status])`, and `WaMessage.status` only moves forward** (`canAdvance`, with `FAILED`/`SKIPPED` ranked above `READ`). | Meta retries a webhook until it gets a 200 and promises no ordering. Both halves are needed: the unique key makes a replayed payload a no-op, and the forward-only rule stops a late `delivered` from undoing a `read`. A failure outranks a read so a late failure is never lost. |
| **An unsigned callback is refused, not accepted.** `X-Hub-Signature-256` is verified with `timingSafeEqual` over the **raw** body; a missing app secret answers 503 rather than skipping the check. | The webhook is a public, unauthenticated write surface that moves campaign state. "Accept anything when not configured" would make it a stranger's write surface — the same reasoning as the phase 8 bounce HMAC. |
| **A `read` implies delivery, backfilled by a guarded `updateMany(… deliveredAt: null)`.** | Receipts can be dropped or arrive out of order; a message cannot be read without having been delivered, so the inference is safe. The guard means an earlier real `delivered` timestamp is never overwritten with a later one. |
| **The campaign screen keeps polling after the campaign is complete**, more slowly, while accepted messages still outnumber delivered + read. | The queue empties in minutes; receipts arrive for hours. A screen that stopped at "completed" would show 0% delivered on a campaign that had in fact reached everybody. |
| **Read is labelled as a floor, not a total**, in the UI. | It only arrives when the recipient has read receipts switched on. Presenting it as an open rate would be a number that is wrong by an unknown amount. |

### Opt-out: the one thing worth being strict about

| Decision | Why |
|---|---|
| **The opt-out list is checked when the audience is resolved AND again as each message is claimed.** | A campaign to 10,000 people takes hours. Somebody who replies STOP at message 300 must be dropped from the remaining 9,700, not merely from the next campaign. |
| **A reply is an opt-out only when the WHOLE message matches a keyword**, allowing a small set of filler words around it. | A substring match makes "non-stop flights to Dubai" an opt-out and loses a contact silently. Requiring the whole message, with `please`/`pls`/`kindly`/`karo`/`mat` and friends allowed around it, matches "please STOP" and "band karo" without matching "we will stop by your office tomorrow". `matchesOptOutKeyword` is pure and tested in both directions. |
| **Error 131026 (not a WhatsApp user) auto-creates an `UNDELIVERABLE` opt-out.** | The same logic as bounce suppression: retrying a number that is not on WhatsApp costs money and achieves nothing. |
| **Removing a `STOP_REPLY` opt-out needs `?force=true`, and the dialog says plainly what it means.** | This is the one action in the module that can get the account restricted. It is deliberately uncomfortable. |
| **Clearing the keyword setting switches automatic opt-out off** rather than falling back to a built-in list. | A silent built-in list is a rule an admin cannot see or change. If the setting is empty, that is the admin's decision and the UI says so. |

### Throttle, caps and failure classification

| Decision | Why |
|---|---|
| **Hourly and daily caps are global settings and are NOT overridable per campaign** (the delay is). | They exist to protect the number's quality rating, which is shared by every campaign. A per-campaign override would let one send spend another's budget. |
| **The daily cap is this app's limit, under Meta's messaging tier, which the Settings panel reads and displays.** | Meta enforces its own ceiling on unique recipients per rolling 24 hours and simply rejects the overflow — queueing past it produces failures, not a wait. |
| **Quiet hours reuse the email channel's DST-correct implementation** (`inQuietHours` now takes a config object). | Two copies of timezone arithmetic is two places to get it wrong. |
| **Failures are classified into retryable / fatal / undeliverable / per-user-limit by Meta's numeric code**, with an HTTP-shape fallback and **retry as the default for anything unrecognised**. | Abandoning a message on an error nobody has seen before loses a send that might have worked; retrying costs a backoff. Code 190 (expired token) is fatal and stops the chunk rather than marking 9,000 rows failed one at a time. `httpStatus: 0` is this app's marker for a transport failure — nothing reached Meta, so the message is still sendable. |
| **Per-user marketing limit (131049 / 471) marks the row `SKIPPED`, not `FAILED`.** | It is Meta throttling that recipient, not a problem with the data. Recording it as a failure would make a clean campaign look broken. |
| **Test mode defaults to ON.** | A WhatsApp message is billed and arrives on a real handset. The safe default is the one that cannot embarrass anybody. |
| **The shared worker takes the minimum of the two channels' next-wake times.** | The email queue's long waits would otherwise starve the WhatsApp queue in the same process. |

### What phase 9 deliberately does not do

- **No free-form (non-template) messages**, not even inside the 24-hour customer-service
  window that the API allows. It is a marketing module; a reply inbox is a different
  product and would need an agent UI to be worth anything.
- **`WaInboundMessage` records inbound messages but nothing answers them.** They exist so
  a STOP can be evidenced and so the data is there if a reply inbox is ever built.
- **No media upload to Meta.** A media header takes a public https URL that Meta fetches
  itself, which is one fewer credential path and one fewer thing to expire.
- **Template categories are whatever Meta decides.** Meta recategorises on submission and
  bills by its own decision; the editor says so rather than pretending the local value is
  authoritative.
- **No WhatsApp data in the phase 8 reports dashboard.** The live campaign screen carries
  the per-campaign figures; cross-channel reporting is a reporting change, not a sending
  one, and mixing an open rate with a read receipt in one table would invite exactly the
  comparison that is not valid.

---

## 9k. Decisions taken while simplifying the flow (post phase 9)

Goal: someone who has never seen the software can send a campaign unaided.

- **One wizard, `/send`**: Who (pick or upload a list) -> What (ready-made
  design + simple editor) -> Review and send. It orchestrates the existing
  services (`createTemplate`/`createCampaign`, `buildPreview`,
  `launchCampaign`); there is no second send path, so audience resolution,
  suppression and throttling are unchanged.
- **Designs, not HTML**: `lib/send/designs.ts` renders Invitation,
  Announcement and Plain letter to HTML and text. User text is escaped and
  `{{ }}` defused; only `[name]`, `[organisation]`, `[city]` become merge tags,
  each with a fallback. The unsubscribe link cannot be removed.
- **Hidden technical controls**: delay, batch size, From/Reply-To overrides and
  events keep safe defaults. The old campaign form and template editor remain
  under Send as advanced screens.
- **Confirmation**: the typed-count gate became a plain confirm dialog. The
  server still re-resolves the audience and refuses if `confirmCount` differs.
- **Practice mode** is test mode, worded for non-technical users.
- **Navigation**: five items (Home, Send, People, Results, Settings), sub-links
  only for the active group, filtered by RBAC. Settings shows essentials first
  with the rest under "Advanced".
- **Guided setup** at `/setup` (settings.manage); Home has a getting-started
  checklist driven by `lib/setup.ts`.
- Wizard state lives in sessionStorage behind a hydration gate.
- WhatsApp stays a separate section under Send (not unified).

## 10. Open items

- **The phase 9 migration has not been applied to a live database.** `prisma/migrations/
  20261211120000_phase9_whatsapp/migration.sql` was hand-written because MariaDB was not
  running on the dev box at the time (`P1001`), and `migrate diff --from-migrations`
  needs a shadow database (`P1013`). It *is* verified against the schema offline:
  `prisma migrate diff --from-empty --to-schema-datamodel` produces all seven `wa_*`
  `CREATE TABLE` statements byte-identically, the same `contacts.phone_e164` column and
  index, and the same twelve foreign keys with the same referential actions. What has not
  happened is execution — run `npm run db:migrate` (dev) or `db:deploy` against a real
  database, then `npm run contacts:backfill-phones -- --dry-run`.
- **Nothing in the WhatsApp module has been tested against the real Graph API.** Template
  sync, template submission, the send call and the webhook are written to the documented
  shapes and are unit-tested where they are pure, but no credential has been exercised.
  Start with Settings → WhatsApp → **Check connection** (reads the number's record, sends
  nothing), then one `hello_world` send to your own handset, then a two-contact campaign
  in test mode.
- **The webhook has not been subscribed**, so no delivery or read receipt has ever been
  received. §9j's idempotency rules are reasoned, not observed.
- **WhatsApp is absent from the reports dashboard** — deliberate for now (§9j), but the
  first person to ask "how did that campaign do?" six months later will want it.
- **Opt-out is per channel.** An email unsubscribe does not stop WhatsApp and a STOP does
  not stop email. That is defensible — they are separate consents — but it is a decision
  nobody has made explicitly, and a contact who asks to be left alone entirely has to be
  removed twice.
- **The live bounce corpus is incomplete.** Four real messages went to dead addresses at
  Google, Microsoft, Yahoo and a no-MX domain; at the time of writing the relay had not
  yet returned a report (§9i). Run `npx tsx scripts/qa/phase8-check.ts --live-only --save`
  once they arrive and record which formats were actually proved.
- **"Stop on reply"** — the IMAP poller now reads the mailbox, so the machinery exists,
  but the feature is not built. It needs a reply matched to a Message (a real reply
  carries the signed Message-ID in `In-Reply-To`) and an enrolment stop reason.
- **A transactional provider as a second send driver.** The send layer is already an
  interface. That buys real delivery receipts and complaint feedback loops, neither of
  which plain SMTP can give — see the end of DELIVERABILITY.md.
- ~~**Vercel cron plan limits**~~ — confirmed, §9i. Hobby is once per day, which makes
  bulk sending there useless; Pro or an external pinger.
- **`nodemailer` is on 7.x and carries a long advisory list** (SMTP command injection via
  `envelope.size`, several addressparser DoS and parsing bugs). `npm audit` wants 10.2.1,
  a breaking change. None is obviously reachable from this code — the app never takes a
  recipient list from an untrusted source — but it should be looked at deliberately
  rather than left sitting on the list.
- **The schema header says dev runs MariaDB 10.4**; it is actually 11.8, and the Compose
  file pins 11.8 to match. The "no SKIP LOCKED" rule the comment justifies is still the
  right rule (it keeps the queue portable), but the stated reason is out of date.
- **Whether `MANAGER` and `VIEWER` are both needed in v1**, or just ADMIN + one staff role.

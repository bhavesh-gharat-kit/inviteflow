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
- **Bounces** — SMTP gives no webhooks. Phase 8 adds an IMAP poller that reads the
  `info@kumarinfotech.com` mailbox, parses DSN reports, and suppresses hard bounces.
  Until then bounce handling is manual. This is the single biggest functional gap versus
  using a transactional provider, and worth revisiting.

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
"Stop on reply" needs the IMAP poller, so it lands with phase 8.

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
      reports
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
src/proxy.ts                          page guard (Next 16's name for middleware) [built]
src/utils/upload/                     ported from reliableverify                 [built]
scripts/create-user.ts                CLI account creation                       [built]
scripts/worker.ts                     VPS long-running runner                    [built, phase 4]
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
| 8 | Reports dashboard, IMAP bounce poller, Docker Compose + Vercel deploy docs | 3 d |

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

## 10. Open items

- **Bounce handling** — manual until phase 8's IMAP poller. If deliverability at
  10k scale matters, adding a transactional provider as a *second* driver later (the send
  layer is already an interface) would give real bounce/complaint webhooks without a
  rewrite.
- **Vercel cron plan limits** — confirm before treating Vercel as the production target.
- **Whether `MANAGER` and `VIEWER` are both needed in v1**, or just ADMIN + one staff role.

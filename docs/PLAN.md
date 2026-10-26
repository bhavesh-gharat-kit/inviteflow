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
- `TrackedLink` — campaignId, originalUrl, slug
- `LinkClick` — messageId, trackedLinkId, clickedAt, userAgent, ip
- `UnsubscribeToken` — contactId, token (indexed), usedAt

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
      contacts · lists · import · templates
      campaigns/[id] · events/[id] · sequences
      reports
  forbidden                                      [built]
  rsvp/[token]                        public, tokenized
  u/[token]                           public unsubscribe
  api/auth/[...nextauth]                         [built]
  api/auth/change-password                       [built]
  api/**                              CRUD, all behind requirePermission()
  api/cron/dispatch                   sender chunk   (CRON_SECRET)
  api/cron/sequences                  follow-up pass (CRON_SECRET)
  api/t/o/[token] · api/t/c/[token]/[slug]
  api/rsvp/[token]
src/lib
  prisma.ts · auth.ts · settings.ts · rbac.ts · nav.ts   [built]
  users.ts · audit.ts · audit-query.ts · passwords.ts    [built, phase 1]
  validation/                                            [built]
  sending/smtp.ts · sending/system-emails.ts             [built, phase 1]
  sending/{dispatcher,render,throttle,suppression}.ts
  contacts/{import,dedup,export}.ts
  events/{rsvp,ics}.ts
src/proxy.ts                          page guard (Next 16's name for middleware) [built]
src/utils/upload/                     ported from reliableverify                 [built]
scripts/create-user.ts                CLI account creation                       [built]
scripts/worker.ts                     VPS long-running runner
```

---

## 8. Build phases

| Phase | Scope | Est. |
|---|---|---|
| 0 | ~~Scaffold, Prisma + MySQL, NextAuth, layouts, Settings layer, port `utils/upload`~~ — **done** | 1 d |
| 1 | ~~Users, roles, middleware guards, audit log, forced password change~~ — **done** (+ Settings screen and the transactional SMTP mailer) | 2 d |
| 2 | Contacts, lists, CSV/XLSX import with mapping + dry-run, suppression | 3 d |
| 3 | Templates, merge-tag renderer, live preview, send-test | 2 d |
| 4 | **Campaigns + queue + dispatcher + both runners + throttle + preview/confirm/pause** | 5 d |
| 5 | Open/click tracking, unsubscribe page + one-click headers | 2 d |
| 6 | Events, tokenized RSVP pages, form schema, responses dashboard, .ics, exports | 4 d |
| 7 | Follow-up sequences | 2 d |
| 8 | Reports dashboard, IMAP bounce poller, Docker Compose + Vercel deploy docs | 3 d |

Ready-to-paste session prompts for each phase, with the model to use, are in
[PHASE-PROMPTS.md](PHASE-PROMPTS.md).

Phase 4 is the one that matters — everything else is CRUD around it. A usable system
exists at the end of phase 4; phase 6 is what makes it an *invitation* platform.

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

## 10. Open items

- **Bounce handling** — manual until phase 8's IMAP poller. If deliverability at
  10k scale matters, adding a transactional provider as a *second* driver later (the send
  layer is already an interface) would give real bounce/complaint webhooks without a
  rewrite.
- **Vercel cron plan limits** — confirm before treating Vercel as the production target.
- **Whether `MANAGER` and `VIEWER` are both needed in v1**, or just ADMIN + one staff role.

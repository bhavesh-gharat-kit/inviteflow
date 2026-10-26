# Phase prompts

One ready-to-paste prompt per phase. Start a **new Claude Code session in
`/home/bhavesh/projects/inviteflow`**, set the model, paste the block.

Each prompt is self-contained — it tells the session to read `docs/PLAN.md` and `README.md`
first, which carry the stack, conventions and full design, so nothing depends on the
session that came before it.

## Model per phase

| Phase | Scope | Model | Why |
|---|---|---|---|
| 1 | Users, settings, audit viewer, mailer | **Sonnet 5.5** | CRUD on a pattern phase 0 already established. |
| 2 | Contacts, lists, CSV import, suppression | **Sonnet 5.5** | Mostly CRUD; the import mapping is fiddly but well-specified. |
| 3 | Templates + merge-tag renderer | **Sonnet 5.5** | Small surface. The one risky part (HTML escaping) is called out in the prompt. |
| 4 | **Campaigns + send queue + dispatcher** | **Opus 5** | Concurrency, claim semantics, idempotency and two different runtimes. The one phase where a subtle bug means double-sending 10,000 emails. |
| 5 | Open/click tracking, unsubscribe | **Sonnet 5.5** | Small, well-understood routes. |
| 6 | Events + tokenized RSVP | **Opus 5** | Public unauthenticated pages — token design, capacity races, file uploads from strangers. Security surface, not just CRUD. |
| 7 | Follow-up sequences | **Sonnet 5.5** | Escalate to Opus 5 if the enrollment state machine gets awkward. |
| 8 | Reports, IMAP bounce poller, deploy | **Opus 5** for the bounce poller, **Sonnet 5.5** for reports + deploy docs | DSN/MIME parsing is genuinely messy; the rest is routine. Consider splitting into two sessions. |

Turn on **fast mode** (`/fast`) for any of the Opus phases if you want quicker output —
it's the same Opus model, just faster, not a downgrade.

---

## Phase 1 — Users, settings screen, audit log viewer

```text
Project: /home/bhavesh/projects/inviteflow — Next.js 16 + Prisma 6 + MariaDB, dev server on port 3100.
Read docs/PLAN.md and README.md first. They carry the stack, conventions and full design.

Build PHASE 1. Phase 0 already shipped the auth plumbing (bcrypt sign-in, lockout, RBAC
matrix in src/lib/rbac.ts, proxy.ts page guard, Settings layer, audit log table). Phase 1
is the screens and APIs on top of it, plus the first real mailer.

Scope:
1. User management (ADMIN only) at /users
   - List with search, role filter, status filter, pagination.
   - Create account: email, name, role. Generates a temporary password, sets
     forcePasswordChange, emails the person their credentials.
   - Edit name/role, deactivate/reactivate, unlock a locked account, reset password
     (regenerates a temp password and re-sends).
   - An admin must not be able to deactivate, demote or delete their own account, and the
     last remaining ADMIN must not be removable. Enforce server-side.
2. Settings screen (ADMIN only) at /settings
   - Render the form from SETTING_SPECS in src/lib/settings.ts — group by `group`, use
     `label`/`help`, pick the input type from `type`. Adding a setting later must need no
     changes here.
   - Secrets (spec.secret) are never sent to the client in full: show a masked placeholder
     and only write when the field is actually changed.
   - "Send test email" button under the SMTP group that proves the credentials work.
3. Audit log viewer (ADMIN only) at /audit-logs — filter by action, user and date range,
   paginated, newest first.
4. Minimal transactional mailer at src/lib/sending/smtp.ts
   - nodemailer transport built from the Settings layer (NOT env directly).
   - sendMail({ to, subject, html, text }) for one-off system emails.
   - This is the foundation phase 4's dispatcher reuses, so keep transport creation
     separate from message building.
   - Respect sendTestMode: when it is on, system emails still go to the real recipient
     (they are transactional, not campaign mail) — but log clearly which path was taken.

Follow the existing patterns:
- Every API route starts with `const guard = await requirePermission('users.manage')` etc.
  A UI-only check is not a check.
- Forms: react-hook-form + a zod schema shared between the client and its API route,
  like src/lib/validation/auth.ts.
- Styling: reuse .field-input, .btn-primary, .card from globals.css. Don't invent new ones.
- Write an audit log row for every mutation (user.create, user.update, user.deactivate,
  settings.update, ...).
- Set `export const instant = false` on session-derived pages.

Acceptance — verify these yourself in the browser before reporting done:
- Create a MANAGER account, confirm the credentials email arrives (or that the SMTP error
  is surfaced clearly if no password is configured yet).
- Sign in as that MANAGER: /users and /settings redirect to /forbidden, and the sidebar
  omits them.
- Changing a throttle value in Settings is reflected without restarting the server.
- A secret field is not present in the page source or the API response.
- `npm run typecheck`, `npm run lint` and `npm run build` are all clean.

Finish by updating the phase table in docs/PLAN.md and committing.
```

---

## Phase 2 — Contacts, lists, CSV/XLSX import, suppression

```text
Project: /home/bhavesh/projects/inviteflow — Next.js 16 + Prisma 6 + MariaDB, dev server on port 3100.
Read docs/PLAN.md (section 5 for the intended data model) and README.md first.

Build PHASE 2: the audience side. Nothing here sends email.

Scope:
1. Prisma models: Contact, ContactList, ContactListMember, Suppression, ImportBatch —
   see docs/PLAN.md section 5. Migrate.
2. /contacts — searchable, filterable, paginated table. Contact detail view with custom
   fields, list memberships, and suppression state. Create/edit/delete by hand.
3. /lists — CRUD, live member counts, add/remove contacts, duplicate a list.
4. /import — the wizard, which is the real work here:
   a. Upload CSV or XLSX (store the file via src/utils/upload with module "import").
   b. Column mapping screen: detected header -> platform field. Unmapped columns go into
      Contact.customFields as JSON. Remember a mapping per filename shape if cheap.
   c. Dry-run preview BEFORE anything is written: counts of new / duplicate-in-file /
      already-exists / invalid-email / suppressed, plus a sample table of the first 20
      rows as they would be stored.
   d. Commit under an ImportBatch, optionally adding every imported contact to a list.
   e. Undo an ImportBatch — deletes exactly the contacts that batch created and nothing
      else.
5. Suppression list screen: view, add manually, remove, with reason and timestamp. Import
   must never resurrect a suppressed address.
6. Export a list or a filtered contact view to CSV.

Data and scale:
- Emails are stored normalised (lowercase, trimmed) via normaliseEmail in src/lib/utils.ts
  and are unique.
- Real files to test against live at
  /media/bhavesh/Shared/7_workstation/marketing/projects/3_coaching-institutes/prospect-data/
  — master-prospect-list-merged.csv has 21k rows with columns
  company_name, type, city, state, phone, email, website, address, source.
  Map company_name -> organisation. Many rows have a blank email; they must import
  cleanly as contacts without one rather than being dropped silently.
  Treat those files as READ-ONLY test input. The Python pipeline there is a separate
  project — do not modify anything under that path.
- 20k-row imports must not take minutes or exhaust memory: stream/parse in chunks and use
  createMany in batches. Say what the actual timing was.

Acceptance — verify yourself:
- Import the real 21k-row CSV end to end; report counts and wall-clock time.
- Re-import the same file: every row is reported as a duplicate, nothing is created twice.
- Undo restores the previous state exactly.
- A suppressed address stays suppressed after an import that contains it.
- typecheck, lint and build all clean.

Finish by updating the phase table in docs/PLAN.md and committing.
```

---

## Phase 3 — Templates and the merge-tag renderer

```text
Project: /home/bhavesh/projects/inviteflow — Next.js 16 + Prisma 6 + MariaDB, dev server on port 3100.
Read docs/PLAN.md (section 6.3) and README.md first.

Build PHASE 3: reusable email templates with merge tags.

Scope:
1. Prisma model Template: name, subject, htmlBody, textBody, variables JSON, version,
   updatedById, timestamps. Migrate.
2. /templates — list, create, edit, duplicate, delete (block deleting one a campaign uses
   once campaigns exist).
3. Editor screen:
   - Subject + HTML body + plain-text body. Both bodies are required; every campaign email
     sends a multipart/alternative, same as the existing Python pipeline does.
   - A merge-tag palette that inserts at the cursor.
   - Live preview rendered against a real contact you pick from a dropdown.
   - Bilingual stays as it is today: ONE template containing both the English and Hindi
     blocks, not two templates. Hindi must survive the round trip through MariaDB — the
     columns are utf8mb4, verify with real Devanagari text.
4. The renderer at src/lib/templates/render.ts — this is the part that matters:
   - Hand-written interpolation. No eval, no Function constructor, no template engine.
   - {{contact.organisation}}, {{contact.city}}, {{contact.type}}, {{event.name}},
     {{event.startsAt}}, {{event.venue}}, {{rsvp_url}}, {{unsubscribe_url}}.
     Event and rsvp tags resolve to a placeholder for now; phases 4 and 6 fill them.
   - Fallbacks: {{contact.organisation|Team}}. A lot of real rows have blank fields, so
     this is not optional.
   - HTML-ESCAPE BY DEFAULT. A contact's organisation name is attacker-influenced data in
     the general case; only {{{triple}}} inserts raw. Write a test proving a contact named
     `<script>alert(1)</script>` renders inert in the HTML body.
   - Escape for the HTML body, do NOT escape for the plain-text body.
   - An unknown tag renders as empty with a warning collected, never as the literal
     "{{contact.nope}}" in a sent email.
   - Export discoverVariables(body) so the editor can list the tags a template uses.
5. "Send test to me" button: renders against a chosen contact and sends via
   src/lib/sending/smtp.ts from phase 1.

Rendering happens at SEND time, not as pre-generated files. The old Python pipeline
pre-rendered one HTML file per prospect; we deliberately do not, so that fixing a typo
mid-campaign fixes every unsent message.

Acceptance — verify yourself:
- A template with Hindi + English renders correctly in the preview and in a real test email.
- The XSS test passes.
- A contact with a blank organisation renders the fallback, not an empty gap.
- typecheck, lint and build all clean.

Finish by updating the phase table in docs/PLAN.md and committing.
```

---

## Phase 4 — Campaigns, the send queue and the dispatcher

> The one that matters. Use **Opus 5**. A subtle bug here means double-sending to 10,000
> people or silently dropping half of them.

```text
Project: /home/bhavesh/projects/inviteflow — Next.js 16 + Prisma 6 + MariaDB, dev server on port 3100.
Read docs/PLAN.md (sections 4, 5 and 6.4) and README.md first. Section 4 describes the
queue architecture in detail — follow it.

Build PHASE 4: campaigns and the sending engine.

THE CENTRAL CONSTRAINT: this must send identically on a VPS and on Vercel. A
10,000-recipient campaign cannot be one long SMTP session inside a serverless function.
So the queue lives in MySQL and sending is claim-based, with ONE dispatchChunk() function
called by two interchangeable runners. Do not write two implementations.

Scope:
1. Prisma models: Campaign, CampaignList, Message, SendCounter, Attachment
   (docs/PLAN.md section 5). Message is unique on (campaignId, contactId) — that uniqueness
   is the backbone of never sending twice. Migrate.
2. src/lib/sending/dispatcher.ts — dispatchChunk({ budgetMs, campaignId? }):
   a. Reclaim stale work: rows CLAIMED with claimedAt older than 10 minutes go back to
      PENDING. Covers a crashed worker and a timed-out serverless function.
   b. Check the rate budget from SendCounter (per hour and per day) plus quiet hours and
      the per-domain-per-minute cap. Return immediately when there is no budget.
   c. Claim atomically:
      UPDATE messages SET status='CLAIMED', claimed_by=?, claimed_at=NOW()
      WHERE status='PENDING' AND next_attempt_at <= NOW()
      ORDER BY priority, id LIMIT ?
      then SELECT the rows by claimed_by.
      DO NOT USE "SELECT ... FOR UPDATE SKIP LOCKED" — dev runs MariaDB 10.4, which does
      not support it. The atomic UPDATE is the portable claim.
   d. Open ONE SMTP connection, send each message with sendDelayMs between, reconnecting
      every sendBatchSize messages. Reuse the transport from src/lib/sending/smtp.ts.
   e. Re-check suppression immediately before each send, not at enqueue time — someone can
      unsubscribe while a campaign is in flight.
   f. Render per contact at send time via the phase 3 renderer.
   g. Record SENT or FAILED, increment SendCounter, and on a retryable SMTP error bump
      attempts with exponential backoff in nextAttemptAt. Give up after N attempts.
   h. Stop cleanly when budgetMs is nearly exhausted, leaving the rest PENDING.
3. The two runners, both thin wrappers over dispatchChunk():
   - scripts/worker.ts — long-running loop for a VPS. Add `npm run worker`. Handle SIGTERM
     by finishing the current message and releasing its claim.
   - src/app/api/cron/dispatch/route.ts — budgetMs ~50s, maxDuration 60, requires the
     CRON_SECRET header, returns a JSON summary.
4. Campaign UI:
   - Create: name, template, audience (one or more lists), attachments, from/reply-to,
     send now or schedule.
   - PREVIEW SCREEN before any send: final recipient count, how many were dropped as
     suppressed / already-sent / invalid, ONE fully rendered sample, and the estimated
     completion time given the current throttle.
   - Confirmation modal requiring the recipient COUNT to be typed. This is the successor to
     the Python pipeline's `Type "SEND" to proceed` and it is not optional.
   - Live campaign view: progress, sent/failed/remaining, current rate, failure list, and
     working Pause / Resume / Cancel.
5. Test mode: when the sendTestMode setting is on, a campaign delivers only to
   sendTestEmails and is logged as such — the real audience is never touched.
6. Attachments pulled from storage via src/utils/upload (the proposal PDF case).

Acceptance — verify yourself, and report what you actually observed:
- Enqueue 200 messages against a local catch-all or a test address with a tiny delay.
  Kill the worker mid-run; restart it. Prove via SQL that every message was sent exactly
  once, and that no row stayed CLAIMED.
- Run two workers concurrently against the same campaign. Prove no message was sent twice.
- Pause mid-campaign: sending actually stops, and resume continues from where it stopped
  without re-sending.
- Hit /api/cron/dispatch without the secret: rejected. With it: sends a bounded chunk and
  returns a summary.
- The hourly cap is respected — show the SendCounter rows.
- typecheck, lint and build all clean.

Finish by updating the phase table in docs/PLAN.md and committing.
```

---

## Phase 5 — Open/click tracking and unsubscribe

```text
Project: /home/bhavesh/projects/inviteflow — Next.js 16 + Prisma 6 + MariaDB, dev server on port 3100.
Read docs/PLAN.md (section 6.5) and README.md first.

Build PHASE 5: tracking and unsubscribe, over plain SMTP with no provider webhooks.

Scope:
1. Prisma models TrackedLink, LinkClick, UnsubscribeToken; open fields on Message
   (openedAt, openCount, clickCount). Migrate.
2. Open tracking: a 1x1 transparent GIF at /api/t/o/[token]. Records first open and a
   count. Must respond fast and never 500 into an email client.
3. Click tracking: at render time, rewrite links in the HTML body to
   /api/t/c/[token]/[linkSlug], storing the original in TrackedLink and 302-ing to it.
   - Do NOT rewrite mailto:, tel:, the unsubscribe link, or anchors.
   - The redirect must only ever go to a URL already stored in TrackedLink — never to a
     URL taken from the request, or it becomes an open redirect.
4. Unsubscribe: /u/[token], one click, writes a Suppression row, shows a plain confirmation
   with no login. Plus a resubscribe path for a mistaken click.
5. Headers on every campaign email: List-Unsubscribe AND
   List-Unsubscribe-Post: List-Unsubscribe=One-Click, with the POST endpoint working
   unauthenticated — Gmail and Yahoo bulk-sender rules expect this.
6. Campaign stats UI: opens, clicks, unique clickers, unsubscribes, per-link breakdown.

Token design: unguessable (crypto random, not an incrementing id or a hash of the email),
and a token must not leak the recipient's address if someone else sees the URL.

Be honest in the UI about what these numbers mean: label opens as approximate. Apple Mail
Privacy Protection inflates them and image blocking deflates them. Clicks are the real
signal and the UI should present them that way.

Acceptance — verify yourself:
- Send a test, open it, click a link: both are recorded against the right Message.
- The unsubscribe link suppresses the address, and a later campaign skips it.
- A forged/unknown token returns a clean 404, not a stack trace.
- The click redirect cannot be made to send a user to an arbitrary URL.
- typecheck, lint and build all clean.

Finish by updating the phase table in docs/PLAN.md and committing.
```

---

## Phase 6 — Events and tokenized RSVP

> Public pages that strangers hit with no login. Use **Opus 5**.

```text
Project: /home/bhavesh/projects/inviteflow — Next.js 16 + Prisma 6 + MariaDB, dev server on port 3100.
Read docs/PLAN.md (section 6.6) and README.md first.

Build PHASE 6: the part that turns this from a mailer into an invitation platform.
Use cases: inviting colleges to a hackathon, teams to a cricket tournament.

Scope:
1. Prisma models Event, Invitation, RsvpResponse (docs/PLAN.md section 5). Migrate.
2. /events — create and manage events: name, type (HACKATHON / TOURNAMENT / WEBINAR /
   SEMINAR / CUSTOM), description, start/end, venue, city, capacity, registration deadline,
   banner image via src/utils/upload.
3. Response form builder: formSchema JSON defining the fields an invitee fills — team name,
   participant count, free text, select, file upload. Keep the builder simple; the schema
   is what matters, since the public page renders from it.
4. Attach an event to a campaign so {{rsvp_url}} resolves per recipient to /rsvp/<token>,
   one unique token per Invitation.
5. Public /rsvp/[token] — NO LOGIN:
   - Prefilled with the invitee's organisation. Accept or Decline. Renders formSchema.
   - Optional file upload (team roster) via src/utils/upload, module "rsvp".
   - On submit: confirmation email with an .ics calendar attachment.
   - Enforce the registration deadline and capacity SERVER-SIDE. Over capacity means
     WAITLISTED, and the capacity check must be inside a transaction so two simultaneous
     submissions cannot both take the last slot.
   - An invitee can change their response until the deadline.
6. Responses dashboard per event: accepted / declined / pending / waitlisted, the form
   answers in a table, and XLSX export.

Security — this is the first unauthenticated write surface in the app, so treat it as such:
- Tokens: crypto-random, high entropy, indexed for lookup, not derived from the email or
  an incrementing id. Enumerating tokens must be useless.
- The public page must expose only that invitee's own data. No contact ids, no list data,
  no other responses.
- Validate every submitted field against formSchema server-side. Never trust the posted
  shape.
- Rate-limit submissions per token and per IP.
- Uploads: enforce the existing FILE_RULES limits and types; a stranger is choosing this
  file.
- No session, so no CSRF token — make sure the endpoint is safe without one (the token in
  the path IS the authorisation; check it on every request).

Acceptance — verify yourself in the browser:
- Create an event, attach it to a campaign, send a test, open the RSVP link from the email,
  accept with a file upload, and see it in the dashboard.
- A wrong/garbage token gives a clean 404.
- Capacity is respected — simulate two concurrent submissions for the last slot.
- Past the deadline the form is closed.
- The .ics opens correctly in a calendar app.
- typecheck, lint and build all clean.

Finish by updating the phase table in docs/PLAN.md and committing.
```

---

## Phase 7 — Follow-up sequences

```text
Project: /home/bhavesh/projects/inviteflow — Next.js 16 + Prisma 6 + MariaDB, dev server on port 3100.
Read docs/PLAN.md (section 6.7) and README.md first.

Build PHASE 7: automated follow-ups — "remind everyone who hasn't responded after 3 days".

Scope:
1. Prisma models Sequence, SequenceStep, SequenceEnrollment (docs/PLAN.md section 5).
   Migrate.
2. /sequences — build a sequence as ordered steps: offsetDays, condition
   (ALWAYS / NO_OPEN / NO_CLICK / NO_RSVP), template.
3. Enrol contacts when a campaign is sent, or manually from a list.
4. The evaluator: src/app/api/cron/sequences/route.ts (CRON_SECRET) plus the same logic
   reachable from scripts/worker.ts, so it runs on both hosting targets exactly like the
   dispatcher does. It finds due enrolments, evaluates each step's condition against
   tracking and RSVP state, and ENQUEUES Message rows. It does not send anything itself —
   phase 4's dispatcher owns sending.
5. Stop conditions, all of them: unsubscribed, suppressed, bounced, RSVP submitted, the
   sequence finished, or a configured maximum number of follow-ups. Record stoppedReason.

Correctness requirements — the failure mode here is emailing someone five times:
- The evaluator must be idempotent. Running it twice in a minute must not enqueue a step
  twice. Advance currentStep in the same transaction that enqueues.
- A contact must never be in two active enrolments for the same sequence.
- Respect quiet hours and the throttle — those live in the dispatcher, so just enqueue and
  let it pace.
- Make the stop checks happen at enqueue time AND rely on the dispatcher's send-time
  suppression re-check.

Acceptance — verify yourself:
- A 2-step sequence with a 0-day offset enqueues step 1, then step 2 only for contacts who
  did not open.
- Running the evaluator twice in a row enqueues nothing the second time. Show the SQL.
- Unsubscribing mid-sequence stops it, with stoppedReason recorded.
- typecheck, lint and build all clean.

Finish by updating the phase table in docs/PLAN.md and committing.
```

---

## Phase 8 — Reports, bounce handling, deployment

> Consider two sessions: the IMAP poller on **Opus 5**, reports and deploy docs on
> **Sonnet 5.5**.

```text
Project: /home/bhavesh/projects/inviteflow — Next.js 16 + Prisma 6 + MariaDB, dev server on port 3100.
Read docs/PLAN.md (sections 6.5 and 9) and README.md first.

Build PHASE 8: close the loop and make it deployable.

Scope:
1. /reports — campaign comparison, sends over time, open/click rates, unsubscribes and
   bounces, event response rates, best send times. CSV/XLSX export. Keep the charts
   readable rather than decorative.
2. IMAP bounce poller — the real gap in SMTP-only delivery, since there are no webhooks:
   - Poll the info@kumarinfotech.com mailbox (IMAP credentials in the Settings layer, same
     pattern as SMTP).
   - Parse DSN / bounce reports: multipart/report with message/delivery-status, plus the
     common non-standard formats real mail servers send.
   - Distinguish HARD bounces (5.x.x — suppress the address immediately) from SOFT bounces
     (4.x.x — count, suppress only after repeated failures). Getting this backwards
     silently destroys a contact list, so be conservative: when the classification is
     ambiguous, treat it as soft.
   - Correlate the bounce back to its Message. Decide between a custom Message-ID that
     encodes the message id and VERP return-path addressing, and explain the choice — VERP
     needs mail-server support, so check before depending on it.
   - Runs from both scripts/worker.ts and a cron route, same dual-runner pattern as
     everything else.
   - Surface bounces in the campaign stats UI.
3. Deployment:
   - docker-compose.yml: Next.js + MariaDB + the worker, with the worker supervised and
     restarting.
   - Vercel notes: cron configuration, and the plan limitation — Hobby cron runs only once
     a day, which makes bulk sending there useless, so per-minute cron needs Pro or an
     external pinger hitting /api/cron/dispatch with the CRON_SECRET. VERIFY the current
     Vercel limits rather than trusting that sentence.
   - A deployment runbook in docs/: env vars, migrations, first admin, worker setup,
     backups.
   - A DELIVERABILITY checklist in docs/: SPF, DKIM and DMARC on kumarinfotech.com; the
     warm-up schedule (100/day for a week, then 300, then 1000 — do not launch 10,913 on
     day one); confirming the mail host's real per-hour cap; one-click unsubscribe; always
     sending the plain-text alternative.

Acceptance — verify yourself:
- Feed the parser real bounce messages (send to a known-dead address on a real domain and
  poll the actual mailbox). Report what it caught and what it missed; do not claim it
  handles formats you did not test.
- A hard bounce suppresses the address and a later campaign skips it.
- docker compose up brings the whole stack up from scratch, migrations and all.
- typecheck, lint and build all clean.

Finish by updating the phase table in docs/PLAN.md and committing.
```

---

## Notes that apply to every phase

- **Start each phase in a fresh session.** These prompts are written to be read cold; a
  long session carrying four phases of context gets worse, not better.
- **One commit per phase**, at the end, after typecheck/lint/build pass.
- **Don't touch the Python pipeline** at
  `/media/bhavesh/Shared/7_workstation/marketing` — separate project, read-only here.
- **Port 3000 is the Batchly dev server.** InviteFlow is on 3100.
- If a phase turns out bigger than its prompt suggests, it is better to finish part of it
  properly and say what was left than to half-build all of it.

# InviteFlow

Bulk email campaigns and event invitations — hackathon invites to colleges, cricket
tournament invites to teams, webinar announcements, or a plain email blast.

Full design: [docs/PLAN.md](docs/PLAN.md). **Phases 0–3 are complete** (see below).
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

Not yet built: campaigns, the send queue, tracking, events/RSVP, sequences. The
sidebar shows these with a `P<n>` badge for the phase they arrive in.

---

## Architecture notes worth knowing before phase 4

**The send queue must work on both a VPS and Vercel.** A 10,000-recipient campaign cannot
be one long SMTP session inside a serverless function, so the queue lives in MySQL and
sending is claim-based: one `dispatchChunk()` function, called either by a long-running
`scripts/worker.ts` on a VPS (production) or by `/api/cron/dispatch` on Vercel
(demo/staging). There is no second implementation to keep in sync.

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

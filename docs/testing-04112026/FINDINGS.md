# Findings — InviteFlow end-to-end test, 4 Nov 2026

Severity: **High** blocks a user or risks data/money · **Medium** wrong or risky behaviour with a workaround · **Low** polish, UX, minor hardening · **Info** observation / confirm intent.
Status: all **Open** unless noted. Nothing in the application source was changed during testing.

| ID | Sev | Area | Title |
|---|---|---|---|
| F-01 | High | Login | Admin account cannot sign in — stored password is not the one in `.admin-credentials.txt` |
| F-02 | High | Environment | Database was 3 migrations behind the code *(fixed during testing)* |
| F-03 | Medium | Login | Deep link is lost after sign-in (always lands on `/dashboard`) |
| F-04 | Medium | Login | No way to recover a password: no "Forgot password", and no CLI reset |
| F-05 | Medium | Layout | App is not responsive — unusable below ~700 px |
| F-06 | Medium | Settings | Settings accept invalid values (bad URL / email / quiet hours / port / batch size 0) |
| F-07 | Low | Login | No show/hide password control anywhere (login, change-password, settings secrets) |
| F-08 | Low | Login | Locked / disabled messages reveal that an email has an account |
| F-09 | Low | Login | Any visitor can lock any account with a handful of bad passwords |
| F-10 | Low | Dashboard | Dashboard still shows "Phase 0 … Sending comes in phase 4" and has no real data |
| F-11 | Low | Campaigns | Attachment type is trusted from the browser — `invoice.pdf.exe` is accepted |
| F-12 | Low | API | `PATCH` is a full replace: omitted fields are silently blanked |
| F-13 | Low | Settings | A secret setting can never be cleared; port/URL have no format hint |
| F-14 | Low | Events | Times are shown in IST with no zone label; entry uses the browser's zone |
| F-15 | Low | UX | No branded 404 / error / loading screens |
| F-16 | Low | Campaigns | Scheduling in the past is accepted when saving (only warned at launch) |
| F-17 | Low | Accessibility | Modals focus the "Close" button, not the first field; some a11y gaps |
| F-18 | Low | Performance | `/api/auth/session` is fetched 2–3× on every navigation |
| F-19 | Low | Ops | System emails (new user, reset) bypass test mode and send real mail |
| F-20 | Info | Events | Waitlist is not auto-promoted when an accepted invitee declines |
| F-21 | Info | Templates | Missing `{{unsubscribe_url}}` is only flagged at launch, not in the editor |
| F-22 | Info | API | `POST /api/events` requires `formSchema` (no default) |

---

## F-01 · High · Admin account cannot sign in

**This is the reported "unable to login".**

*Evidence.* `users` row for `kumardwivedi862@gmail.com`: `role=ADMIN`, `status=ACTIVE`, `force_password_change=0`, `last_login_at=2026-10-26 07:34`, `failed_attempts=2`. The audit log has a `user.login.failed` from 4 Nov 09:34 (the user's attempt) and one from this test (my check of the file password).
`.admin-credentials.txt` still holds the one-time password from the seed. Using it returns **401**.

*Root cause.* Not a code bug. `force_password_change=0` means the account already went through the forced change, so the seed password was replaced by one only its owner knows. The credentials file is therefore stale. The login code itself is fine — fresh accounts for all three roles sign in correctly (AUTH-03/04, UI test).

*Why it stays stuck.* There is no recovery path (see F-04): `npm run user:create` refuses an email that already exists, `db:seed` does nothing because an admin exists, and the UI offers no "forgot password".

*Current state.* `failed_attempts=2`. The lockout threshold is a setting (`authMaxFailedAttempts`); a few more wrong guesses will lock the account for `authLockoutMinutes`.

*Fix.* Reset the password (needs the user's go-ahead — see README → "Decision needed"). Add a CLI reset (F-04) so this never needs hand-edited SQL.

## F-02 · High · Database 3 migrations behind *(fixed during testing)*

`prisma migrate status` showed `events_rsvp_invitations`, `sequences` and `phase8_bounces` unapplied. Without them the Events, Follow-ups, Reports (bounce) and RSVP screens fail. I ran `npx prisma migrate deploy` (additive only; DB had no events/sequences data). Recommend a startup check or a README line: "run `npm run db:deploy` after every pull".

## F-03 · Medium · Deep link lost after sign-in

*Steps.* Signed out → open `/campaigns` → redirected to `/login?callbackUrl=http%3A%2F%2Flocalhost%3A3100%2Fcampaigns` → sign in.
*Expected.* Land on `/campaigns`. *Actual.* Land on `/dashboard` (confirmed in the browser).
*Cause.* NextAuth puts an **absolute** URL in `callbackUrl`; `LoginForm.tsx` only honours values that `startsWith('/')`. Same-origin absolute URLs should be accepted (compare `new URL(x).origin` with `location.origin`, then use `pathname + search`). Keep rejecting other origins — the current guard is right to.

## F-04 · Medium · No password recovery

No "Forgot password?" link; the only reset is an admin pressing the key icon on Users (which e-mails a temporary password). If the *only* admin forgets theirs, recovery needs SQL. Suggest `npm run user:reset-password -- --email …` (same pattern as `create-user.ts`, writing to the gitignored credentials file) and, longer term, an emailed reset link.

## F-05 · Medium · Not responsive

At 375 px the 190 px sidebar stays open with no hamburger; content is squeezed to ~150 px and the page scrolls sideways (`scrollWidth 583 > 375`). Filter cards, tables and forms are unusable on a phone. At 800 px the Contacts table scrolls horizontally (it has `overflow-x-auto`) but hides Lists/Status columns off-screen with no visual cue. Screenshots: `evidence/mobile-375-contacts-not-responsive.jpg`, `evidence/contacts-800px-table-clipped.jpg`.
*Fix.* Collapse the sidebar into a drawer below `md`; stack filter grids; add a scroll shadow to wide tables.

## F-06 · Medium · Settings accept invalid values

`PUT /api/settings` returned **200** for: `mailFromEmail="not-an-email"`, `appBaseUrl="not a url"`, `sendQuietHours="banana"`, `smtpPort="99999999"`, `sendBatchSize="0"`. (Int fields do reject text and negatives.) These flow straight into every outgoing email's sender, every tracking/RSVP/unsubscribe link, and the throttle. Because the DB value overrides the env value, one typo can silently break sending until someone notices. (All were reverted to blank during testing.)
*Fix.* Per-key validators in `lib/validation/settings.ts`: email, `http(s)` URL, port 1–65535, `HH-HH|off`, batch size ≥ 1, and test the SMTP connection on save.

## F-07 · Low · No show/hide password

Confirmed on `/login`, `/change-password` (3 fields) and the settings secret fields (SMTP/IMAP password). No eye toggle, no caps-lock hint, no strength meter (only the static rule text "At least 10 characters, with a letter and a number"). Evidence: `evidence/login-no-show-password.jpg`.

## F-08 · Low · Account enumeration via error messages

`authorize()` throws `ACCOUNT_DISABLED` / `ACCOUNT_LOCKED` **before** checking the password, and the form shows distinct text for them. Anyone can learn that an address has an account and whether it is disabled or locked, with no password. Unknown email and wrong password are correctly identical (AUTH-02). Fix: verify the password first; only reveal lock/disabled state after a correct password (or show the generic message).

## F-09 · Low · Lockout can be used against the real admin

Lockout is per account only (AUTH-06: locked after repeated failures). With no per-IP throttle, an unauthenticated visitor can lock the admin out repeatedly. Add IP-level throttling and/or an admin-visible "unlock" notification. (The admin can unlock other users; an admin locking themselves out needs another admin or SQL — see F-04.)

## F-10 · Low · Stale dashboard

`/dashboard` says "Phase 0 is in place… Sending comes in phase 4" and lists "Built so far" — development scaffolding (`dashboard/page.tsx:67,106,113`). It also shows "Users 4" etc. but nothing about campaigns, sends, RSVPs or bounces, although all of that exists. Evidence: `evidence/dashboard-stale-phase-copy.jpg`.

## F-11 · Low · Attachment type trusted from the client

`POST /api/campaigns/attachments` stored `invoice.pdf.exe` (content `MZ`) because the browser-supplied MIME type was `application/pdf` (ATT-04). The file is then attached to **every** recipient's email. `.exe` with a real exe MIME is rejected (ATT-02), 16 MB is rejected (ATT-03). Fix: validate the extension (and reject double extensions), sniff magic bytes, and re-derive the MIME type server-side.

## F-12 · Low · PATCH wipes omitted fields

`PATCH /api/contacts/:id` with `{email, name, city}` blanked the contact's `state` (CON-09 first run). The UI always sends the full form so users don't see it, but any API client or future partial form will destroy data. Either rename to `PUT` semantics or make omitted keys mean "unchanged".

## F-13 · Low · Secrets cannot be cleared

A blank secret means "leave unchanged" (by design), so an SMTP/IMAP password can never be removed from the UI once set. Add a "Clear" action. Also add placeholder/format hints for port and URL fields.

## F-14 · Low · Time zones

Public RSVP page, emails and reports are hard-coded to `Asia/Kolkata`, but the page never says "IST", and the `datetime-local` inputs in the event form use the *browser's* zone. An organiser outside India would enter one time and invitees would see another. Append the zone label, or show it beside the input.

## F-15 · Low · No branded error pages

No `not-found.tsx`, `error.tsx` or `loading.tsx` anywhere under `src/app`. Unknown routes and unknown ids (`/contacts/zzz`) return a correct 404 but show Next's bare default page with no sidebar or way back. A thrown server error would show the default error screen.

## F-16 · Low · Past schedule accepted on save

`POST /api/campaigns` with `scheduledAt` in 2020 → 201 (CMP-04). The launch screen does warn ("launching will start sending immediately"), so this is not dangerous, but the form could reject it earlier.

## F-17 · Low · Accessibility

- Modal (native `<dialog>`) opens with focus on the **Close** button, not the first field (New contact, etc.).
- Icon-only buttons in tables *do* have `aria-label`/`title` (good: Users page).
- Not exercised: screen-reader order, colour contrast of the lighter slate text, keyboard operation of the form builder.

## F-18 · Low · Duplicate session requests

Each page navigation triggers 2–3 `GET /api/auth/session` (seen in the network log). Harmless but wasteful; pass `session` to `SessionProvider` from the server layout and set `refetchOnWindowFocus={false}`.

## F-19 · Low · System emails ignore test mode

Creating a user or resetting a password sends the temporary password by real SMTP to whatever address was typed, even with Test mode ON (campaign mail *is* diverted — verified). Expected for credentials mail, but note: the temporary password travels in plain text, and QA runs against `@example.test` addresses generate bounces into the IMAP inbox the poller reads.

## F-20 · Info · Waitlist not auto-promoted

Capacity 1: A accepted, B waitlisted; A then declined; B stayed WAITLISTED until a manager used **Promote** (RSVP-10 flow). If automatic promotion is intended, it is not happening.

## F-21 · Info · Unsubscribe link warning only at launch

Template editor/preview shows no warning when `{{unsubscribe_url}}` is missing; the campaign launch screen does warn, and the `List-Unsubscribe` header is always sent.

## F-22 · Info · `formSchema` required on events

`POST/PATCH /api/events` returns 400 `formSchema: expected object` when omitted. Fine for the UI; a default of `{fields: []}` would make the API friendlier.

---

### Verified working (selection)

Server-enforced RBAC on every page and API (anon 401/redirect, viewer read-only, manager no admin pages) · lockout and unlock · case/space-insensitive email login · forced password change gate (pages 307, APIs 403) · password policy (length, letter, number, match, differs) · self-demote/deactivate/delete blocked · deactivated user's live session rejected on next API call · duplicate detection (email, name+org) · CSV formula-injection neutralised on export · import preview classification, single commit, undo · optimistic locking on templates (409) · launch gated by typed recipient count; test mode diverts all mail to the test address · open pixel, click redirect, one-click unsubscribe (RFC 8058) and resubscribe · RSVP token shape/404, CSP + no-store, unknown answer keys dropped, HTML escaped, capacity + waitlist under load, per-token rate limit (429) · cron endpoints reject missing/wrong secret · settings never return secrets, audit log stores only `secret:true` · SVG and fake-PNG banners rejected.

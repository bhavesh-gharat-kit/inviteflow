# InviteFlow — UI/UX test and improvement list, 7 Dec 2026

| | |
|---|---|
| App | InviteFlow 0.1.0 on `http://localhost:3100` (dev server; Next.js 16.4.6 installed today, the running server was still on 16.4.3 in memory) |
| Roles used | QA ADMIN and QA VIEWER (the `qa-*@example.test` accounts from the 4 Nov run), plus signed-out |
| Viewports | 1440×900 desktop, 768×1024 tablet, 375×812 mobile |
| Pages covered | Login, dashboard, contacts (list, search, detail, new-contact modal), lists, import, suppression, templates (list, editor), campaigns (list, new, detail), events (list, new, detail), public RSVP page, follow-ups (list, new, detail), reports, users, settings, audit log, change password, user menu, sign-out, 404 |
| Result | **36 improvement points** below (I-01 … I-36). The 4 Nov findings F-03 to F-22 are still open (F-04 only partly); their status is at the end, and they appear in the table only where today found something new |
| Not covered | Anything that sends real email (launching a campaign, creating or resetting a user, test sends), opening an unsubscribe link (that act unsubscribes), XLSX import, the worker process, real inbox rendering. All of these were covered or listed on 4 Nov |

**Priority:** **P1** fix before real users touch it · **P2** noticeably better day-to-day · **P3** polish.

## Fix status — P1 items (7 Dec 2026, same day)

All P1 items are done. Code changes are in the working tree (not yet committed). Each was checked in the browser against the dev server, plus `tsc`, ESLint, `npm test` (117/117, 7 new) and `next build`.

| ID | Fix | Where | Verified |
|---|---|---|---|
| I-01 | Sidebar is `sticky top-0 h-screen`; its menu scrolls inside itself | `components/layouts/Sidebar.tsx` | Scrolled 600 px on Events: sidebar top stays 0, height 900 |
| I-02 | Header is sticky too (bonus, P2) | `app/(dashboard)/layout.tsx` | Header top stays 0 after scrolling |
| I-03 | Below 1024 px the sidebar is hidden; a menu button opens a drawer (Escape, backdrop or a link closes it; page behind doesn't scroll). Drawer is portalled to `<body>` because the header's blur would otherwise squash it | `Sidebar.tsx` (`MobileNav`) | 375 px: page 375 px wide (was 583), drawer full height, tapping Lists navigates and closes |
| I-05 | `aria-current="page"` on the active link (bonus, P3) | `Sidebar.tsx` | Present on the current item |
| I-08 | New `PasswordInput` with an eye button (`aria-pressed`, "Show/Hide password") on all six password fields | `components/ui/PasswordInput.tsx`, login, change password, settings | Toggled text ↔ password on login |
| I-09 | Login form clears its password field right after a successful sign-in; change-password form resets after success | `LoginForm.tsx`, `ChangePasswordForm.tsx` | Hidden login form's password length 0 after sign-in (was 15) |
| I-10 | Same-origin absolute callback URLs are accepted (reduced to their path); other origins, `//host`, `javascript:` and `/login` fall back to `/dashboard` | `lib/callback-url.ts` (+ unit tests) | Opened `/events` signed out → signed in → landed on `/events` |
| I-14 | Dashboard rebuilt: quick actions by role, health warnings, sent last hour / today against the caps, last-30-day totals (same definitions as Reports), sending & scheduled campaigns with progress, upcoming events with acceptances vs capacity, latest RSVP responses | `lib/dashboard.ts`, `app/(dashboard)/dashboard/page.tsx` | Rendered as Admin; no console errors |
| I-15 | Infrastructure details removed from the dashboard; configuration warnings (SMTP, public URL, bounce checking) show to admins only (bonus, P2) | same | Warnings filtered by role in code |
| I-22 | `useUnsavedChangesGuard`: confirm before any in-app link and the browser's "Leave site?" on reload/close, in Settings and the template, campaign, event and follow-up editors | `lib/hooks/useUnsavedChangesGuard.ts` | Settings: clicking Dashboard with an edit prompted; Cancel kept the page and the edit |
| I-23 | Settings: section index (sticky on desktop), sticky save bar showing "You have unsaved changes" / "All changes saved" with a Discard button, Save disabled when nothing changed; every number setting has a min/max enforced on client **and** server, shown as "Allowed: 1–100" with a "Default: 5" placeholder | `SettingsForm.tsx`, `lib/settings.ts`, `lib/validation/settings.ts` (+ unit tests) | Lockout attempts = 0 → "Must be between 1 and 100", not sent; server schema rejects 0 and port 70000 |
| I-36 | Test data removed with a new, safer script after a full backup (see note below) | `docs/testing-04112026/cleanup-safe.sql` | Dry run (rolled back) matched expectations; after the real run every table except `users` (1: your admin), `settings` (5) and `audit_logs` (238) is empty, and a QA session now lands on `/login?expired=1` |

**I-36 note.** The original `cleanup.sql` turned foreign-key checks off (orphan rows) and missed some QA rows, so it was **not** used. Instead:
1. Backup: `~/inviteflow-backups/2026-12-07-before-qa-cleanup/` holds `inviteflow.sql` (full `mysqldump`) and `public-uploads.tar.gz` (the 17 uploaded test files). Restore with `mysql --skip-ssl -uroot -h127.0.0.1 inviteflow < …/inviteflow.sql` and `tar -xzf …/public-uploads.tar.gz`.
2. `docs/testing-04112026/cleanup-safe.sql` ran in one transaction with foreign-key checks on and removed 12 QA users (including `qa-admin`/`qa-manager`/`qa-viewer`), 29 contacts, 17 lists, 15 templates, 13 campaigns, 13 events, 10 follow-up sequences and 10 imports, plus every child row through the cascades, and the 443 audit entries written by the QA accounts.
3. The 17 uploaded test files were deleted from `public/uploads`.
Kept: your admin account, the 5 settings rows (all blank, meaning "use the default"), the bounce mailbox cursor, send counters, rate limits and the remaining 238 audit entries.

**New observation (P3).** The browser console once showed a Content-Security-Policy error for an inline `style` on one of the public pages (RSVP or unsubscribe, which use a nonce-only CSP). Not investigated; worth checking that those pages' styles all carry the nonce.

## Summary table

| ID | Pri | Area | Improvement |
|---|---|---|---|
| I-01 | P1 | Layout | Sidebar is not sticky; it scrolls off the page |
| I-02 | P2 | Layout | Top header (user menu) is not sticky either |
| I-03 | P1 | Layout | No mobile or tablet navigation; sidebar is a fixed 240 px at every width |
| I-04 | P3 | Layout | 13 flat sidebar items with no grouping |
| I-05 | P3 | A11y | Active sidebar item has no `aria-current` |
| I-06 | P2 | Navigation | Detail pages have generic tab titles ("Campaign — InviteFlow") |
| I-07 | P2 | Navigation | 404 is Next's default black page, with no layout or way back |
| I-08 | P1 | Sign-in | No show/hide password control anywhere (6 password fields) |
| I-09 | P1 | Sign-in | Typed password stays in a hidden login form after sign-in |
| I-10 | P1 | Sign-in | Link opened before sign-in is lost; always lands on `/dashboard` |
| I-11 | P2 | Sign-in | No "Forgot password?" (only the admin button and today's CLI script) |
| I-12 | P2 | Account | Change password: no strength meter, no live rule checklist, drops the app layout |
| I-13 | P2 | Account | User menu: Escape doesn't close it, button has no accessible name, no profile page |
| I-14 | P1 | Dashboard | Dashboard is leftover build notes ("Phase 0…", "Built so far") with no real data |
| I-15 | P2 | Dashboard | Viewers see infrastructure details (SMTP host, user count, `STORAGE_PROVIDER`) |
| I-16 | P2 | Tables | No column sorting on any table |
| I-17 | P2 | Tables | No row selection or bulk actions |
| I-18 | P3 | Tables | Table headers don't stay visible on long tables |
| I-19 | P2 | Filters | Contacts filters: always fully expanded, search not live, full page reload, empty URL params |
| I-20 | P3 | Tables | Fixed page size (25 / 50); no per-page choice |
| I-21 | P2 | Forms | Required fields are not marked anywhere |
| I-22 | P1 | Forms | Unsaved edits are thrown away without warning |
| I-23 | P1 | Settings | 4,400 px single page, Save only at the bottom, number fields unbounded |
| I-24 | P3 | Modals | Modal focuses "Close", not the first field; dialog has no accessible title |
| I-25 | P2 | Campaigns | New campaign: raw merge tags in template picker, no list search, no recipient total |
| I-26 | P2 | Campaigns | Campaign detail shows "(SMTP default) <(SMTP default)>" and a 2020 send date without warning |
| I-27 | P2 | Templates | Raw HTML textarea editor; plain text must be hand-written; no mobile preview |
| I-28 | P3 | Follow-ups | Two unlabeled dropdowns; status badge is inside the page heading |
| I-29 | P3 | Import | Abandoned uploads stay "Uploaded / Continue" forever, with no discard in the list |
| I-30 | P3 | Audit log | Raw action codes in the filter, no export, no text search |
| I-31 | P3 | Reports | Only preset date ranges; bounce warning tells end users to run `npm run worker` |
| I-32 | P2 | Events | RSVP page has no "Add to calendar"; admin event times have no time zone |
| I-33 | P2 | Contacts | Contact detail shows no history (emails sent, opens, clicks, RSVPs) |
| I-34 | P2 | Copy | Page descriptions are written for developers, not users |
| I-35 | P3 | Perf | Page switches take 1.2–6 s in dev; measure in a production build |
| I-36 | P1 | Data | 4 Nov QA data (13 users, 29 contacts, campaigns…) is still in the database |

---

## Layout and navigation

### I-01 · P1 · Sidebar is not sticky
*Observed.* `<aside>` computes to `position: static`. Its height equals the whole document (1,748 px on Contacts). After scrolling 900 px on Contacts, the sidebar's top is at −848 px, so all navigation is off screen. See `evidence/contacts-top.png` → `evidence/contacts-scrolled-sidebar-gone.png`. Pages taller than the window: contacts, lists, templates, campaigns, events, reports, users, settings (4,397 px), audit log (3,817 px).
*Cause.* `src/components/layouts/Sidebar.tsx:47` — `flex w-60 shrink-0 flex-col …` with no sticky positioning.
*Fix.* Add `sticky top-0 h-screen` to the `<aside>`. Its `<nav>` already has `overflow-y-auto`, so a long menu still scrolls inside the sidebar.

### I-02 · P2 · Header is not sticky
*Observed.* `<header>` is static, so the user menu (change password, sign out) is out of reach once you scroll.
*Fix.* `sticky top-0 z-10` on the header in `src/app/(dashboard)/layout.tsx`. A page-level action bar (the page title plus its main button, e.g. "New campaign") is worth making sticky too.

### I-03 · P1 · No mobile or tablet navigation (extends 4 Nov F-05)
*Observed.* At 375 px the sidebar keeps its 240 px, so the content column is 135 px wide and the page grows to 583 px wide (`evidence/mobile-375-contacts.jpg`). At 768 px the campaigns table is 663 px wide inside a 463 px box, so the Created column is cut off and scrolls sideways (`evidence/tablet-768-campaigns.jpg`). There is no hamburger or menu button.
*Fix.* Below the `lg` breakpoint, hide the sidebar behind a menu button in the header, opening as an off-canvas drawer. Optionally offer an icon-only rail at `md`. Stack the filter grids into one column on small screens.

### I-04 · P3 · Sidebar has no grouping
13 items in one list. Suggested groups: **Audience** (Contacts, Lists, Import, Suppression) · **Messaging** (Templates, Campaigns, Follow-ups) · **Events** (Events & RSVP) · **Insights** (Reports) · **Admin** (Users, Settings, Audit log).

### I-05 · P3 · Active sidebar item has no `aria-current`
The current page is highlighted visually only. Add `aria-current="page"` to the active link.

### I-06 · P2 · Generic titles on detail pages
"Contact — InviteFlow", "Campaign — InviteFlow", "Event — InviteFlow" and "Follow-up sequence — InviteFlow" are the same for every record. Browser tabs, history and bookmarks can't tell them apart. Use the record name, e.g. "QA Hack 1793… · Event — InviteFlow", via `generateMetadata`.

### I-07 · P2 · Default 404 page (4 Nov F-15, still open)
Both `/this-page-does-not-exist` and `/campaigns/doesnotexist123` show Next's black "404 · This page could not be found." screen, with no app layout, no link home and a dark theme unlike the rest of the app (`evidence/404-default.jpg`). Add `app/not-found.tsx`, plus a `(dashboard)/not-found.tsx` that keeps the sidebar, and branded `error.tsx` / `loading.tsx`.

---

## Sign-in and account

### I-08 · P1 · No show/hide password (4 Nov F-07, still open)
Six password fields have no visibility toggle: login; change password (current, new, confirm); Settings → SMTP password and IMAP password. A shared `PasswordInput` component with an eye button (`aria-pressed`, `aria-label="Show password"`) fixes all six.

### I-09 · P1 · Typed password stays in the page after sign-in *(new)*
*Observed.* After a successful sign-in, the login page is not removed. It stays mounted inside a hidden `<main style="display:none">` while you use the app, and its password `<input>` still holds the typed value (`value.length` was 15, the length of the password I typed). Next 16 keeps recently visited routes mounted so Back/Forward is instant; the login form never clears itself.
*Risk.* Anything that can read the DOM in that tab (a malicious extension, an XSS bug elsewhere, a shared screen with devtools open) can read the password in plain text for as long as the tab is open.
*Fix.* In `src/components/auth/LoginForm.tsx`, call `reset()` (react-hook-form) right after `signIn` succeeds and before `router.push`. Alternatively, leave the login page with a full navigation (`window.location.assign(target)`) so nothing from it survives.

### I-10 · P1 · Link opened before sign-in is lost (4 Nov F-03, still open)
Re-confirmed today: signed out → open `/campaigns` → redirected to `/login?callbackUrl=http%3A%2F%2Flocalhost%3A3100%2Fcampaigns` → sign in → landed on `/dashboard`. The cause is unchanged (`LoginForm.tsx:58` only accepts values starting with `/`, but NextAuth sends a full URL). Accept same-origin full URLs too.

### I-11 · P2 · No "Forgot password?" (4 Nov F-04, partly done)
Today added `npm run user:reset-password -- --email …` for operators. Users still have no self-service path. Add a "Forgot password?" link that emails a short-lived, single-use reset link. That flow must also respect test mode (4 Nov F-19).

### I-12 · P2 · Change password page
- The rules ("at least 10 characters, with a letter and a number") are static text. Add a live checklist that ticks as you type, and a strength meter.
- There is no inline "passwords don't match" message while typing the confirmation.
- Opened from the user menu, the page drops the sidebar and header, and its only exit is "Back to dashboard" rather than back to where you were. Keep the app layout for a voluntary change, and the minimal layout only for a forced change.

### I-13 · P2 · User menu
- Escape does not close it (checked with a real key press); clicking outside does.
- The trigger button has no accessible name. The accessibility tree shows just `button`, with no `aria-haspopup` or `aria-expanded`.
- Its only items are Change password and Sign out. There is no "My profile" to change your own display name, and no way to see your own role or last sign-in.

---

## Dashboard

### I-14 · P1 · Dashboard is leftover build notes (4 Nov F-10, still open)
It still says "Phase 0 is in place … Sending comes in phase 4." and shows a "Built so far" developer checklist. Suggested contents: emails sent today and this week against the hourly/daily cap; campaigns currently sending or scheduled (with progress); upcoming events with accepted/capacity counts; recent RSVPs; bounce and unsubscribe rate over the last 30 days; health warnings (test mode on, bounce poller stale, public URL still localhost).

### I-15 · P2 · Viewers see infrastructure details *(new)*
Signed in as a Viewer, the dashboard shows the SMTP server name (`mail.kumarinfotech.com`), the number of user accounts, the storage provider and the raw setting name `STORAGE_PROVIDER`. Show these cards to admins only, and never show setting names.

---

## Tables, lists and filters

### I-16 · P2 · No column sorting
None of the 13 tables checked can be sorted: contacts, lists, imports, suppression, templates, campaigns, events, event responses, sequences, users, audit log. Make at least the name, date and status columns sortable, with `aria-sort` on the header.

### I-17 · P2 · No bulk actions
No table has row checkboxes. The most-wanted bulk actions: contacts → add to list, remove from list, suppress, archive, delete, export selected; suppression → remove; users → deactivate.

### I-18 · P3 · Headers scroll away on long tables
The audit log shows 50 rows (3,817 px) and contacts 25. Make `thead` sticky inside the scroll container.

### I-19 · P2 · Contacts filters
- All eight filters (Search, State, City, Type, Source, List, Email address, Status) are always shown, pushing the table below the fold on a 900 px screen (`evidence/contacts-top.png`). Show Search, plus a "More filters" toggle and chips for the filters that are active.
- Search runs only on Enter or the Filter button. Make it run 300 ms after typing stops.
- Submitting the form does a **full page reload** rather than an in-app navigation, and the URL fills with empty parameters: `?q=Alice&state=&city=&type=&source=&list=&email=&status=`. Push only the non-empty values with `router.push`.
- The same pattern applies to the Users, Suppression, Campaigns, Events and Audit log filters.

### I-20 · P3 · Fixed page size
Contacts show 25 per page and the audit log 50, with no choice. Add a 25/50/100 selector, and show the total on every list (contacts already does: "1–25 of 29").

---

## Forms

### I-21 · P2 · Required fields are not marked
None of the form inputs checked has `required` or a visible marker, including new contact (Email), new campaign (name, template, lists) and new event (name, start). You only find out after pressing Save. Mark them with an asterisk and `aria-required`, and validate on blur.

### I-22 · P1 · Unsaved edits are discarded without warning *(new)*
I changed Settings → From name and clicked Dashboard in the sidebar. The page changed with no prompt and nothing was saved; the same applies to the template editor and the campaign and event forms. Track a dirty state and confirm on in-app navigation and `beforeunload`. A "You have unsaved changes" bar doubles as the sticky save bar (I-23).

### I-23 · P1 · Settings page (extends 4 Nov F-06 and F-13)
- One 4,397 px page with six sections: Application, SMTP & sender, Sending & throttle, Bounce handling (IMAP), Organisation & branding, Sign-in security. The only **Save settings** button sits at the very bottom (y ≈ 4,337 px) and is not sticky. Add tabs or a section index on the left, and a sticky save bar.
- All 14 number fields have `min=0` and no `max` or placeholder. "Failed sign-ins before lockout = 0", "Max emails per hour = 0" and "Parallel SMTP connections = 0" can all be typed. Add sensible ranges and a hint showing the current default.
- Secret fields show "•••••••• saved — type to replace" (good), but have no show-toggle (I-08) and no clear button (F-13).

### I-24 · P3 · Modals (4 Nov F-17, still open)
New contact opens a native `<dialog>`. Escape and the backdrop work, but focus goes to the Close button instead of the Email field, and the dialog has no `aria-labelledby` pointing at its "New contact" heading (`evidence/new-contact-modal.png`).

---

## Feature screens

### I-25 · P2 · New campaign
- The template dropdown shows raw subjects: "NoUnsub 1793… — Hello {{contact.name|friend}}". Render the subject with sample data, or show the template name only.
- Lists are one long checkbox list (17 today) with no search, select-all or member count total. Show "N recipients after suppression" live as lists are ticked, before you reach the review screen.

### I-26 · P2 · Campaign detail
- *From* shows `(SMTP default) <(SMTP default)>` and *Reply-To* `(SMTP default)`. Show the actual resolved sender, e.g. `Kumarinfotech <info@…> (from Settings)`.
- A draft dated *When 1 Jan 2020, 15:30* shows no warning on the detail page (4 Nov F-16).

### I-27 · P2 · Template editor
(`evidence/template-editor.png`) The live preview with a chosen sample contact is good. Missing:
- the HTML body is a plain textarea: no syntax highlighting, line numbers, formatting or visual editor;
- the plain-text body must be written by hand; offer "Generate from HTML";
- the preview has no mobile-width or dark-mode toggle, though most invitations are read on phones;
- a missing `{{unsubscribe_url}}` is only flagged at launch (4 Nov F-21).

### I-28 · P3 · Follow-up sequence detail
The "Enrol a list" and response-filter dropdowns have no label (`SELECT` with no accessible name, twice). The status badge sits inside the `<h1>`, so the heading reads "Order 1793786494551 Off". Move the badge outside the heading.

### I-29 · P3 · Import history
Uploads that were never mapped stay in the list as **Uploaded · 0 rows · Continue** forever (five `headeronly.csv` rows today). Add a "Discard" action on the row, and an automatic clean-up after a few days.

### I-30 · P3 · Audit log
The action filter lists raw codes (`campaign.cancel`, `list.members.add`, `suppression.resubscribe`, …). Show readable labels grouped by area. Add CSV export and a text search over target and details.

### I-31 · P3 · Reports
- Ranges are presets only (7 / 30 / 90 days, 12 months). Add a custom from–to range, and campaign and event filters.
- The bounce warning says "The runner needs to be running (npm run worker) or a cron hitting /api/cron/bounces." That's for an operator. Show it to admins only, worded as an action ("Bounce checking has stopped — contact your administrator").

### I-32 · P2 · Events and RSVP
- The public RSVP page has no "Add to calendar" (`.ics` download, plus Google/Outlook links).
- Admin event lists show "11 Nov 2026 15:32" with no time zone (4 Nov F-14); the RSVP page shows the long date but no zone either.

### I-33 · P2 · Contact history
The contact detail page shows fields, lists and suppression status, but nothing that happened to the contact: campaigns sent, opens and clicks, RSVP answers, follow-up enrolments, bounces. A per-contact timeline is the usual first thing people look for.

### I-34 · P2 · Developer-facing copy
Examples: Campaigns — "progress survives a restart because every recipient is its own queue row"; Templates — "every email is sent as multipart/alternative. The plain-text body is not HTML-escaped"; Dashboard — `STORAGE_PROVIDER`; Reports — `npm run worker`, `/api/cron/bounces`. Rewrite in plain language and move implementation notes to `docs/`.

### I-35 · P3 · Page switch speed (with 4 Nov F-18)
In-app navigation took 1.2–3.5 s on most pages and 6 s on Settings. This is the dev server, which compiles on first visit, so measure in `next build && next start` before acting. Also still open: `/api/auth/session` is fetched 2–3 times per navigation (F-18).

### I-36 · P1 · QA test data still in the database
The 4 Nov run left 13 users (including `qa-admin`/`qa-manager`/`qa-viewer`, whose known password is written in that run's README), 29 contacts, 17 lists, 15 templates, 13 campaigns, 13 events and 10 sequences, all `example.test`/QA-named. Run `docs/testing-04112026/cleanup.sql` (after a backup) before this database is used for real or is reachable by anyone else.

---

## Still open from 4 Nov (`docs/testing-04112026/FINDINGS.md`)

No application code has changed since that run apart from today's `src/lib/rbac.ts` prerender fix. So every finding below is still open; the ones re-checked in the browser today are marked.

| ID | Sev | Status today |
|---|---|---|
| F-01 | High | **Resolved** — admin password reset today with `npm run user:reset-password`; sign in, then change it |
| F-02 | High | Fixed during the 4 Nov run |
| F-03 | Medium | Open — re-confirmed (I-10) |
| F-04 | Medium | Partly — CLI reset added; no self-service reset (I-11) |
| F-05 | Medium | Open — re-confirmed at 375 and 768 px (I-03) |
| F-06 | Medium | Open — re-confirmed: number fields have no upper bounds (I-23) |
| F-07 | Low | Open — re-confirmed on all six password fields (I-08) |
| F-08 | Low | Open (not re-tested) |
| F-09 | Low | Open (not re-tested) |
| F-10 | Low | Open — re-confirmed (I-14) |
| F-11 | Low | Open (not re-tested) |
| F-12 | Low | Open (not re-tested) |
| F-13 | Low | Open (I-23) |
| F-14 | Low | Open — re-confirmed (I-32) |
| F-15 | Low | Open — re-confirmed (I-07) |
| F-16 | Low | Open — re-confirmed on campaign detail (I-26) |
| F-17 | Low | Open — re-confirmed (I-24) |
| F-18 | Low | Open (I-35) |
| F-19 | Low | Open (not re-tested; would send real mail) |
| F-20–F-22 | Info | Open (not re-tested) |

## Working well (checked today)

- Role gating: a Viewer sees no create, edit or delete buttons, and Import, Users, Settings and Audit log are absent from their sidebar.
- Login errors are generic ("Incorrect email or password."), and empty-field validation shows inline.
- Back after sign-out returns to the login page, not cached app pages.
- Template editor's live preview with a chosen sample contact.
- Native `<dialog>` modals close on Escape and make the page behind them inert (though the page can still scroll).
- The public RSVP page is clean and personal (checked at desktop width only).
- No console errors during the whole run, apart from the expected 401 from a deliberate wrong-password attempt.
- Reports has charts for sends over time, campaign comparison, bounces, event response and send times, plus XLSX/CSV export.

## Side effects of this run

- Signed in as `qa-admin@example.test` (one deliberate wrong password first, then success) and `qa-viewer@example.test`, then signed out of both. Your own admin account was not used or touched.
- Typed into Settings → From name but did **not** save; nothing changed.
- Opened one RSVP page for a QA invitation (already declined) without submitting.
- No emails sent, no records created, edited or deleted.

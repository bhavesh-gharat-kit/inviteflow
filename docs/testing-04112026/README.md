# InviteFlow — end-to-end test, 4 Nov 2026 (`docs/testing-04112026/`)

| | |
|---|---|
| App | InviteFlow 0.1.0 (Next.js 16.4.3, NextAuth 4, Prisma 6 / MariaDB) at `http://localhost:3100` (dev server) |
| Roles tested | ADMIN, MANAGER, VIEWER, anonymous |
| Result | **221 / 223 automated checks pass**; 110/110 unit tests pass; `tsc` clean; ESLint clean on app code. **22 findings** logged (2 High, 4 Medium, 13 Low, 3 Info) |
| Start here | [`FINDINGS.md`](FINDINGS.md) |

## 1. Why you couldn't log in

The code is fine. **The admin's password is not the one in `.admin-credentials.txt`.** The account (`kumardwivedi862@gmail.com`) already completed its forced password change on 26 Oct, so the one-time password in that file is dead; signing in with it returns 401, and the app has no password-recovery path. Details and fix: [F-01](FINDINGS.md#f-01--high--admin-account-cannot-sign-in), [F-04](FINDINGS.md#f-04--medium--no-password-recovery).
Separately, the database was three migrations behind the code (events/RSVP, follow-ups, bounces); that is fixed ([F-02](FINDINGS.md#f-02--high--database-3-migrations-behind-fixed-during-testing)).

## 2. Decision needed

The admin password is still unknown. Options: (a) I reset it to a generated temporary password written to `.admin-credentials.txt` and force a change at next sign-in; (b) you remember it / try again (2 failed attempts are on record, 5 locks the account); (c) use one of the QA accounts below meanwhile.

## 3. What was tested

| Layer | How | Where |
|---|---|---|
| Page access by role (20 pages × 4 roles) | HTTP | [`TEST-CASES.md`](TEST-CASES.md) `RBAC`, FINDINGS "Verified working" |
| API: auth, users, contacts, lists, suppression | `suite1.mjs` | AUTH, RBAC, USR, CON, LST, SUP |
| API: templates, import, events, campaigns, sequences | `suite2.mjs` | TPL, IMP, EVT, CMP, SEQ |
| Launch → real SMTP send (test mode) → dispatcher | `suite3.mjs` | CMP-10…15 |
| Public: open/click tracking, unsubscribe, RSVP, capacity, rate limit | `suite4.mjs` | TRK, UNS, RSVP |
| Settings, audit, reports, change-password, sequences, cron, uploads | `suite5.mjs` | SET, AUD, RPT, PW, SEQ, BNC, CMP, ATT, BAN |
| UI: login, sign-out, deep link, contacts/campaigns/template/event/import/reports/users/settings/audit, 375 px mobile, modal, console | Browser pane, manual | FINDINGS F-03, F-05, F-07, F-10, F-15, F-17; `evidence/*.jpg` |
| Project's own checks | `npm test`, `npm run typecheck`, `npm run lint` | 110/110 · clean · clean |

**Not covered** (needs real inboxes/credentials or a long time): rendering of received emails in Gmail/Outlook, real bounce messages round-tripping through IMAP (poller ran against the live mailbox: 1 message examined, 0 reports), the long-running `npm run worker`, XLSX import (CSV only), S3/mediahost storage providers, follow-up sequences actually firing days later (only create/enrol/pause/cron-evaluate), browser matrix beyond the built-in browser, load/performance.

## 4. Re-running

Dev server must be up on 3100 and the three QA accounts must exist (below).

```bash
cd docs/testing-04112026
for s in 1 2 3 4 5; do node suite$s.mjs; done   # suite2 writes state.json that 3 and 4 read
```
Suites are re-runnable (data is suffixed with a timestamp). `suite3` really sends 2 mails via your SMTP, diverted to the test address in `SEND_TEST_EMAILS`. `suite4` is rate-limited per token (10 / 10 min), so don't loop 4 without 2 and 3. Expected result: only `CMP-04` and `ATT-04` fail until those findings are fixed.

## 5. Side effects of this test run (please read)

> **Cleaned up on 7 Dec 2026.** All test accounts, data and uploaded files below were removed with `cleanup-safe.sql` after a full backup; see `docs/testing-07122026/IMPROVEMENTS.md` (I-36). Do not run the older `cleanup.sql`.

- **Applied 3 pending migrations** to the `inviteflow` DB (`prisma migrate deploy`).
- **Created accounts with a known password** (`QaTest-Pass1234`): `qa-admin@example.test` (ADMIN), `qa-manager@example.test`, `qa-viewer@example.test`, plus ~10 throw-away `qa-*@example.test` users. **Delete them before this DB is ever reachable by anyone else**; `cleanup.sql` does so (not run).
- **Real emails sent through your SMTP** (`info@batchly.kumarinfotech.com`): 2 campaign mails per run diverted to `bhavesh.gharat.kit@gmail.com` (links point at localhost); and ~15 system mails (new-user/reset credentials, one test-send) addressed to undeliverable `@example.test`. Expect bounce reports in that mailbox; the bounce poller may record them against the QA addresses only.
- Test data left in the DB: ~26 contacts, lists, templates, campaigns, events, sequences, suppressions, audit rows (all `example.test`/`QA`-named).
- Settings were exercised with bad values and **restored to blank** (env values apply again). `SEND_TEST_MODE` was never changed and is still **ON**.
- Your own admin row was not modified (its `failed_attempts` rose from 1 to 2 from my one check of the stale credential).
- No application source was modified. New files are only under `docs/testing-04112026/`.

## 6. Folder contents

`README.md` this file · `FINDINGS.md` every finding with steps/cause/fix · `TEST-CASES.md` all 223 automated checks · `suite*.mjs`, `lib.mjs` the scripts · `results-suite*.json` raw results · `evidence/` run logs + screenshots · `cleanup.sql` data removal (unexecuted) · `state.json` ids shared between suites.

# Automated test cases — final run

**221/223 passed.** The 2 failing checks are real product findings, cross-referenced in `FINDINGS.md`. Generated from `results-suite*.json`; re-run with `node suiteN.mjs` (see README).


## AUTH

| ID | Check | Result | Note |
|---|---|---|---|
| AUTH-01 | wrong password rejected (401) | PASS |  |
| AUTH-02 | unknown email gives same status as wrong password | PASS |  |
| AUTH-03 | email is case-insensitive at login | PASS |  |
| AUTH-04 | email with surrounding spaces still logs in | PASS |  |
| AUTH-05 | session endpoint returns user + role, no password hash | PASS |  |
| AUTH-06 | account locks after repeated failures | PASS |  |
| AUTH-07 | admin can unlock account | PASS |  |

## RBAC

| ID | Check | Result | Note |
|---|---|---|---|
| RBAC-POST/contacts-anon | anon POST /api/contacts -> 401 | PASS |  |
| RBAC-POST/contacts-viewer | viewer POST /api/contacts -> 403 | PASS |  |
| RBAC-POST/contacts-manager | manager POST /api/contacts -> 201 | PASS |  |
| RBAC-POST/lists-anon | anon POST /api/lists -> 401 | PASS |  |
| RBAC-POST/lists-viewer | viewer POST /api/lists -> 403 | PASS |  |
| RBAC-POST/lists-manager | manager POST /api/lists -> 201 | PASS |  |
| RBAC-POST/users-anon | anon POST /api/users -> 401 | PASS |  |
| RBAC-POST/users-viewer | viewer POST /api/users -> 403 | PASS |  |
| RBAC-POST/users-manager | manager POST /api/users -> 403 | PASS |  |
| RBAC-PUT/settings-anon | anon PUT /api/settings -> 401 | PASS |  |
| RBAC-PUT/settings-viewer | viewer PUT /api/settings -> 403 | PASS |  |
| RBAC-PUT/settings-manager | manager PUT /api/settings -> 403 | PASS |  |
| RBAC-POST/templates-anon | anon POST /api/templates -> 401 | PASS |  |
| RBAC-POST/templates-viewer | viewer POST /api/templates -> 403 | PASS |  |
| RBAC-POST/templates-manager | manager POST /api/templates -> 400 | PASS |  |
| RBAC-POST/campaigns-anon | anon POST /api/campaigns -> 401 | PASS |  |
| RBAC-POST/campaigns-viewer | viewer POST /api/campaigns -> 403 | PASS |  |
| RBAC-POST/campaigns-manager | manager POST /api/campaigns -> 400 | PASS |  |
| RBAC-POST/events-anon | anon POST /api/events -> 401 | PASS |  |
| RBAC-POST/events-viewer | viewer POST /api/events -> 403 | PASS |  |
| RBAC-POST/events-manager | manager POST /api/events -> 400 | PASS |  |
| RBAC-POST/sequences-anon | anon POST /api/sequences -> 401 | PASS |  |
| RBAC-POST/sequences-viewer | viewer POST /api/sequences -> 403 | PASS |  |
| RBAC-POST/sequences-manager | manager POST /api/sequences -> 400 | PASS |  |
| RBAC-POST/suppressions-anon | anon POST /api/suppressions -> 401 | PASS |  |
| RBAC-POST/suppressions-viewer | viewer POST /api/suppressions -> 403 | PASS |  |
| RBAC-POST/suppressions-manager | manager POST /api/suppressions -> 400 | PASS |  |

## USR

| ID | Check | Result | Note |
|---|---|---|---|
| USR-01 | duplicate email rejected (409) | PASS |  |
| USR-02 | invalid email rejected (400) | PASS |  |
| USR-03 | invalid role rejected (400) | PASS |  |
| USR-04 | blank name rejected (400) | PASS |  |
| USR-05 | admin cannot deactivate themselves | PASS |  |
| USR-06 | admin cannot demote themselves | PASS |  |
| USR-07 | admin cannot delete themselves | PASS |  |
| USR-08 | name with HTML accepted/stored literally | PASS |  |
| USR-09 | name over 100 chars rejected | PASS |  |
| USR-10 | deactivate user | PASS |  |
| USR-11 | deactivated user cannot log in | PASS |  |
| USR-12 | delete user | PASS |  |
| USR-13 | patch missing user -> 404 | PASS |  |

## CON

| ID | Check | Result | Note |
|---|---|---|---|
| CON-01 | create contact | PASS |  |
| CON-02 | duplicate email (case-different) rejected | PASS |  |
| CON-03 | empty contact rejected | PASS |  |
| CON-04 | invalid email rejected | PASS |  |
| CON-05 | contact without email accepted (name/org only) | PASS |  |
| CON-06 | identical email-less contact handled (dedupe/identityKey) | PASS |  |
| CON-07 | update contact | PASS |  |
| CON-08 | search by name | PASS |  |
| CON-09 | filter by state+city | PASS |  |
| CON-10 | bad page / over-long q does not 500 | PASS |  |
| CON-11 | SQL-ish search string is harmless | PASS |  |
| CON-12 | export returns CSV with header | PASS |  |
| CON-13 | CSV export neutralises formula injection (=, +, -, @) | PASS |  |
| CON-14 | custom fields stored | PASS |  |
| CON-15 | name > 190 chars rejected | PASS |  |
| CON-16 | unicode/emoji name stored intact | PASS |  |
| CON-17 | update missing contact -> 404 | PASS |  |
| CON-18 | delete contact | PASS |  |

## LST

| ID | Check | Result | Note |
|---|---|---|---|
| LST-01 | create list | PASS |  |
| LST-02 | duplicate list name handled (409 or allowed) | PASS |  |
| LST-03 | blank list name rejected | PASS |  |
| LST-04 | add member by id | PASS |  |
| LST-05 | adding same member twice is idempotent | PASS |  |
| LST-06 | add all matching filter | PASS |  |
| LST-07 | adding nonexistent contact id does not 500 | PASS |  |
| LST-08 | duplicate list | PASS |  |
| LST-09 | remove member | PASS |  |
| LST-10 | rename list | PASS |  |
| LST-11 | viewer cannot delete list | PASS |  |

## SUP

| ID | Check | Result | Note |
|---|---|---|---|
| SUP-01 | add suppression | PASS |  |
| SUP-02 | duplicate suppression idempotent/409 | PASS |  |
| SUP-03 | invalid email rejected | PASS |  |
| SUP-04 | invalid reason rejected | PASS |  |
| SUP-05 | list/search suppression | PASS |  |
| SUP-06 | remove suppression | PASS |  |

## TPL

| ID | Check | Result | Note |
|---|---|---|---|
| TPL-01 | create template | PASS |  |
| TPL-02 | blank html body rejected | PASS |  |
| TPL-03 | blank text body rejected | PASS |  |
| TPL-04 | blank subject rejected | PASS |  |
| TPL-05 | duplicate template name handled | PASS |  |
| TPL-06 | preview renders merge tags with sample contact | PASS |  |
| TPL-07 | preview with unknown/unclosed tags does not 500 and reports problems | PASS |  |
| TPL-08 | preview of <script> body returned (rendered in sandboxed iframe in UI?) not 500 | PASS |  |
| TPL-09 | update template with correct version | PASS |  |
| TPL-10 | stale version rejected (optimistic lock, 409) | PASS |  |
| TPL-11 | duplicate template | PASS |  |
| TPL-12 | viewer can list templates | PASS |  |
| TPL-13 | template w/o unsubscribe link — accepted (is there a warning?) | PASS |  |
| TPL-14 | test-send ignores a client-supplied recipient (always to self) - NOTE: sends a real mail | PASS |  |

## IMP

| ID | Check | Result | Note |
|---|---|---|---|
| IMP-01 | upload CSV | PASS |  |
| IMP-02 | non CSV/XLSX file rejected | PASS |  |
| IMP-03 | no file rejected | PASS |  |
| IMP-04 | empty CSV rejected, no 500 | PASS |  |
| IMP-05 | header-only CSV rejected or zero rows, no 500 | PASS |  |
| IMP-06 | viewer cannot upload | PASS |  |
| IMP-07 | preview | PASS |  |
| IMP-08 | preview classifies dup-in-file, invalid and existing rows | PASS |  |
| IMP-09 | mapping without any email column is flagged/handled | PASS |  |
| IMP-10 | commit import with new list | PASS |  |
| IMP-11 | second commit of same batch refused (no double import) | PASS |  |
| IMP-12 | imported contact exists | PASS |  |
| IMP-13 | undo import | PASS |  |
| IMP-14 | undo removes imported contacts | PASS |  |

## EVT

| ID | Check | Result | Note |
|---|---|---|---|
| EVT-01 | create event | PASS |  |
| EVT-02 | end before start rejected | PASS |  |
| EVT-03 | deadline after start rejected | PASS |  |
| EVT-04 | capacity 0 rejected | PASS |  |
| EVT-05 | capacity -1 rejected | PASS |  |
| EVT-06 | missing start rejected | PASS |  |
| EVT-07 | past start date allowed? (record behaviour) | PASS |  |
| EVT-08 | create event with custom form | PASS |  |
| EVT-09 | bad form field key rejected | PASS |  |
| EVT-10 | update event | PASS |  |
| EVT-11 | viewer can read events | PASS |  |

## CMP

| ID | Check | Result | Note |
|---|---|---|---|
| CMP-01 | create campaign (draft) | PASS |  |
| CMP-02 | no list rejected | PASS |  |
| CMP-03 | schedule w/o date rejected | PASS |  |
| CMP-04 | schedule in the past rejected | **FAIL** | 201 {"campaign":{"id":"cmw1y61di010gcpbk549zy0ih","name":"Past 1793786494551","templateId":"cmw1y5xf900yucpbkp1txvcss","eventId":"cmw1y5zsc0 |
| CMP-05 | nonexistent template rejected | PASS |  |
| CMP-06 | invalid replyTo rejected | PASS |  |
| CMP-07 | viewer cannot launch | PASS |  |
| CMP-08 | launch with wrong confirm count refused | PASS |  |
| CMP-09 | edit draft campaign | PASS |  |
| CMP-10 | launch in test mode with right confirm count | PASS |  |
| CMP-11 | second launch refused | PASS |  |
| CMP-12 | cannot edit a launched campaign | PASS |  |
| CMP-13 | cannot delete a launched campaign | PASS |  |
| CMP-14 | cron dispatch with secret runs | PASS |  |
| CMP-15 | progress endpoint readable by viewer | PASS |  |
| CMP-16 | launch scheduled campaign -> SCHEDULED | PASS |  |
| CMP-17 | pause scheduled | PASS |  |
| CMP-18 | resume | PASS |  |
| CMP-19 | cancel | PASS |  |
| CMP-20 | bad action rejected | PASS |  |

## SEQ

| ID | Check | Result | Note |
|---|---|---|---|
| SEQ-01 | create sequence | PASS |  |
| SEQ-02 | 6 steps rejected | PASS |  |
| SEQ-03 | zero steps rejected | PASS |  |
| SEQ-04 | maxFollowUps 6 rejected | PASS |  |
| SEQ-05 | offset 91 days rejected | PASS |  |
| SEQ-06 | negative offset rejected | PASS |  |
| SEQ-07 | fractional offset rejected | PASS |  |
| SEQ-08 | NO_RSVP without an event handled | PASS |  |
| SEQ-09 | steps not in ascending day order handled | PASS |  |
| SEQ-10 | unknown template in step rejected | PASS |  |
| SEQ-11 | enrol list into sequence | PASS |  |
| SEQ-12 | pause sequence | PASS |  |
| SEQ-13 | viewer cannot enrol | PASS |  |
| SEQ-14 | cron sequences with secret | PASS |  |

## TRK

| ID | Check | Result | Note |
|---|---|---|---|
| TRK-01 | open pixel returns image/gif 200 | PASS |  |
| TRK-02 | open pixel is no-cache | PASS |  |
| TRK-03 | open recorded (open_count>=1) | PASS |  |
| TRK-04 | bogus open token returns 404, not 500 | PASS |  |
| TRK-05 | click redirects 302 to the original URL | PASS |  |
| TRK-06 | click recorded | PASS |  |
| TRK-07 | unknown link slug does not redirect off-site / 500 | PASS |  |
| TRK-08 | click with bad message token: no open redirect | PASS |  |

## UNS

| ID | Check | Result | Note |
|---|---|---|---|
| UNS-01 | unsubscribe page loads, does not unsubscribe on GET alone | PASS |  |
| UNS-02 | one-click POST unsubscribes (RFC 8058) | PASS |  |
| UNS-03 | address is suppressed | PASS |  |
| UNS-04 | second unsubscribe is idempotent | PASS |  |
| UNS-05 | resubscribe works | PASS |  |
| UNS-06 | resubscribe lifts suppression | PASS |  |
| UNS-07 | bad unsubscribe token -> 404 not 500 | PASS |  |

## RSVP

| ID | Check | Result | Note |
|---|---|---|---|
| RSVP-01 | RSVP page loads | PASS |  |
| RSVP-02 | RSVP page sends a CSP and no-store | PASS |  |
| RSVP-03 | bad token -> 404 | PASS |  |
| RSVP-04 | GET marks invitation VIEWED | PASS |  |
| RSVP-05 | accept without required fields rejected, not saved | PASS |  |
| RSVP-06 | capacity 1: first accepted, second waitlisted | PASS |  |
| RSVP-07 | unknown answer key "evil" not stored | PASS |  |
| RSVP-08 | HTML in answer is escaped when re-rendered | PASS |  |
| RSVP-09 | viewer can export responses (xlsx) | PASS |  |
| RSVP-10 | viewer cannot promote | PASS |  |
| RSVP-11 | per-token POST limit (10 per 10 min fixed window; 25 tries span at most 2 windows) returns 429 | PASS |  |

## SET

| ID | Check | Result | Note |
|---|---|---|---|
| SET-01 | settings GET never returns secret values | PASS |  |
| SET-02 | unknown setting key rejected (strict) | PASS |  |
| SET-03 | int setting rejects text | PASS |  |
| SET-04 | int setting rejects negative | PASS |  |
| SET-05 | bool setting rejects garbage | PASS |  |
| SET-06 | batch size 0 is accepted? (could stall sending) - record | PASS |  |
| SET-07 | SMTP port 99999999 (out of range) accepted? - record | PASS |  |
| SET-08 | appBaseUrl "not a url" accepted? (breaks every email link) - record | PASS |  |
| SET-09 | quiet hours "banana" accepted? - record | PASS |  |
| SET-10 | from email "not-an-email" accepted? - record | PASS |  |
| SET-11 | manager gets 403 on test-email | PASS |  |

## AUD

| ID | Check | Result | Note |
|---|---|---|---|
| AUD-01 | audit log lists entries | PASS |  |
| AUD-02 | audit filters work | PASS |  |
| AUD-03 | bad date filter does not 500 | PASS |  |
| AUD-04 | audit records settings change | PASS |  |
| AUD-05 | audit has no password/secret in meta | PASS |  |

## RPT

| ID | Check | Result | Note |
|---|---|---|---|
| RPT-campaigns | report export campaigns | PASS |  |
| RPT-daily | report export daily | PASS |  |
| RPT-bounces | report export bounces | PASS |  |
| RPT-events | report export events | PASS |  |
| RPT-sendtimes | report export sendtimes | PASS |  |
| RPT-bad | report export bad section does not 500 | PASS |  |
| RPT-days | days=-1 / days=abc do not 500 | PASS |  |

## PW

| ID | Check | Result | Note |
|---|---|---|---|
| PW-01 | new account has forcePasswordChange=true in session | PASS |  |
| PW-02 | forced-change user redirected away from /dashboard | PASS |  |
| PW-03 | forced-change user can still call data APIs (gate is page-level only) - record | PASS |  |
| PW-04 | wrong current password rejected | PASS |  |
| PW-05 | weak new password (short) rejected | PASS |  |
| PW-06 | new password without digit rejected | PASS |  |
| PW-07 | mismatched confirm rejected | PASS |  |
| PW-08 | same as current rejected | PASS |  |
| PW-09 | valid change succeeds | PASS |  |
| PW-10 | old password no longer works | PASS |  |
| PW-11 | existing session after change picks up flag after update() | PASS |  |
| PW-12 | anonymous change-password -> 401 | PASS |  |

## BNC

| ID | Check | Result | Note |
|---|---|---|---|
| BNC-01 | cron bounces with secret (IMAP poll) | PASS |  |

## ATT

| ID | Check | Result | Note |
|---|---|---|---|
| ATT-01 | attach small PDF | PASS |  |
| ATT-02 | .exe attachment rejected | PASS |  |
| ATT-03 | oversize attachment (16MB > 15MB cap) rejected | PASS |  |
| ATT-04 | double extension .pdf.exe rejected | **FAIL** | 201 {"attachment":{"id":"cmw1y5j4800ymcpbkmgasaz75","name":"invoice.pdf.exe","size":2,"mimeType":"application/pdf"}} |

## BAN

| ID | Check | Result | Note |
|---|---|---|---|
| BAN-01 | SVG banner (script vector) rejected | PASS |  |
| BAN-02 | fake PNG (bad magic bytes) rejected | PASS |  |

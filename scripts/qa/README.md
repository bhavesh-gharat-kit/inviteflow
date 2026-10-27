# QA harness — phase 4 (campaigns and the send queue)

These scripts reproduce the acceptance checks recorded in
[docs/PLAN.md §9e](../../docs/PLAN.md). They exist because the interesting claims about a
send queue — "nothing was sent twice", "pausing really stops it", "the hourly cap is
respected" — are only worth something if they are checked against what a mail server
actually received, not only against the application's own tables.

Nothing here runs in production. The scripts point the DB-backed SMTP settings at a local
sink and must be followed by `phase4-restore.ts`.

## The sink

```bash
node scripts/qa/smtp-sink.mjs 2525 /tmp/sink.log
```

A plain-TCP SMTP server that accepts any credentials and appends one JSON line per accepted
recipient. That log is the independent record: counting distinct `to` values in it is how
"exactly once" was verified.

To exercise retries, reject some recipients:

```bash
FAIL_PATTERN='qa-send-001[0-4]@' FAIL_CODE=450 node scripts/qa/smtp-sink.mjs 2525 /tmp/sink.log
```

`450` is retried with exponential backoff until `sendMaxAttempts`; `550` fails immediately.

## A run

```bash
node scripts/qa/smtp-sink.mjs 2525 /tmp/sink.log &

# Points the SMTP + throttle settings at the sink (backing up the originals once),
# creates 200 QA contacts, a list, a plain template and a campaign, and launches it.
npx tsx scripts/qa/phase4-setup.ts --contacts 200 --delay 150 --launch

npm run worker            # or: curl -X POST localhost:3100/api/cron/dispatch -H "x-cron-secret: $CRON_SECRET"

npx tsx scripts/qa/phase4-control.ts <campaignId> pause
npx tsx scripts/qa/phase4-control.ts <campaignId> resume
npx tsx scripts/qa/phase4-control.ts <campaignId> cancel

npx tsx scripts/qa/phase4-teardown.ts --yes    # remove the QA data
npx tsx scripts/qa/phase4-restore.ts           # put the settings back
```

`phase4-setup.ts` flags: `--contacts N`, `--delay MS`, `--batch N`, `--hour N`,
`--test-mode`, `--launch`.

## Checking the result

```sql
-- nothing left mid-flight, and one row per contact
SELECT status, COUNT(*) FROM messages WHERE campaign_id = '…' GROUP BY status;
SELECT COUNT(*) FROM messages WHERE campaign_id = '…' AND claimed_by IS NOT NULL;
SELECT COUNT(*) FROM (SELECT contact_id FROM messages WHERE campaign_id = '…'
                       GROUP BY contact_id HAVING COUNT(*) > 1) x;

-- the rate-limit ledger
SELECT scope, bucket, count FROM send_counters ORDER BY scope, bucket;
```

```bash
# what the mail server itself accepted
python3 - <<'EOF'
import json, collections
rows = [json.loads(l) for l in open('/tmp/sink.log')]
to = collections.Counter(r['to'] for r in rows)
print('deliveries:', len(rows), 'distinct recipients:', len(to))
print('delivered twice:', [k for k, v in to.items() if v > 1] or 'none')
EOF
```

## Two things that will bite

- **A blank DB setting falls back to the env var.** Writing `smtpUser = ''` does not give
  you an auth-less connection — it resolves to `SMTP_USER` from `.env`. That is why the sink
  accepts any credentials and the setup script writes non-blank ones.
- **`SEND_STALE_CLAIM_MINUTES=1`** makes the 10-minute stale-claim reclaim observable in
  seconds. Use it when testing crash recovery; never set it in production.

---

# QA harness — phase 5 (tracking and unsubscribe)

Reproduces the checks recorded in [docs/PLAN.md §9f](../../docs/PLAN.md). Same principle as
phase 4: judge the result by what the mail server received, not by what the app's tables say.

```bash
# the sink, now saving every message in full so the links and headers can be read back
RAW_DIR=/tmp/sink-raw node scripts/qa/smtp-sink.mjs 2525 /tmp/sink.log &

# point SMTP at the sink (backs up the real settings), then the phase 5 fixtures
npx tsx scripts/qa/phase4-setup.ts --contacts 1
npx tsx scripts/qa/phase5-setup.ts --contacts 5 --launch      # prints CAMPAIGN_ID=…
```

The links in the email are built from **Settings → Public base URL**, so it must match the
server you are testing. A stale server on the same port will happily send untracked mail and
make every check meaningless — confirm what is listening (`ss -ltnp`) before you start:

```bash
npm run build && npx next start -p 3102          # a port nothing else is using
# set appBaseUrl to http://localhost:3102 (Settings, or the settings table), then:
curl -X POST localhost:3102/api/cron/dispatch -H "x-cron-secret: $CRON_SECRET"
RAW_DIR=/tmp/sink-raw BASE=http://localhost:3102 npx tsx scripts/qa/phase5-check.ts <campaignId>
```

`phase5-check.ts` is a **single-run** check: it expects zero opens and an address that is not
yet suppressed, so make a fresh campaign (`phase5-setup.ts`) for each run. It leaves one
address unsubscribed; run `phase5-setup.ts --launch` again and dispatch to confirm the next
campaign skips it (preview shows `dropped.suppressed = 1`, and the sink log has no mail to it).

Clean up: `phase5-teardown.ts --yes`, `phase4-teardown.ts --yes`, `phase4-restore.ts`, and
delete the `appBaseUrl` settings row if you added one.

---

# QA harness — phase 6 (events and tokenized RSVP)

Reproduces the checks recorded in [docs/PLAN.md §9g](../../docs/PLAN.md). Same principle as
phases 4 and 5: judge the result by what the HTTP server and the SMTP sink actually produced,
not by what the app's own tables say.

```bash
# the sink, saving every message in full so the .ics can be read back
RAW_DIR=/tmp/sink-raw node scripts/qa/smtp-sink.mjs 2525 /tmp/sink.log &

# point SMTP at the sink (backs up the real settings), then the phase 6 fixtures
npx tsx scripts/qa/phase4-setup.ts --contacts 1
npx tsx scripts/qa/phase6-setup.ts --contacts 5 --capacity 2 --launch   # prints EVENT_ID=… CAMPAIGN_ID=…
```

**Run the checks against a production build**, not `next dev`, and on a port you have confirmed
is running the build you just made (`ss -ltnp`). A stale server on the port makes every result
meaningless — that happened once during phase 5 and once during phase 6.

```bash
npm run build && npx next start -p 3121
# set Settings → Public base URL to http://localhost:3121, then:
curl -X POST localhost:3121/api/cron/dispatch -H "x-cron-secret: $CRON_SECRET"
BASE=http://localhost:3121 RAW_DIR=/tmp/sink-raw npx tsx scripts/qa/phase6-check.ts <eventId>
```

`phase6-check.ts` covers the 404s, what the public page exposes, server-side validation of the
posted answers, **capacity under concurrent submissions**, changing a response, and the `.ics`.
The capacity round resets every invitation for the event first, so run it on fixtures, never on
real data.

For the closed-form check, make a second fixture set whose deadline is already past:

```bash
npx tsx scripts/qa/phase6-setup.ts --contacts 2 --capacity 5 --deadline-past
# the campaign cannot send to a closed event usefully, so create the invitations directly
# and point the check at that event id instead
```

## The one check worth running twice

Capacity under concurrency is the only claim here that a passing test does not prove by itself
— a test that cannot fail proves nothing. Confirm it can:

```bash
# comment out BOTH "FOR UPDATE" clauses in submitRsvp() (lib/events/rsvp.ts), rebuild, re-run
```

With the event-row lock gone, five simultaneous submissions for a capacity of one all come back
ACCEPTED. Put it back and exactly one does.

## Clean up

```bash
npx tsx scripts/qa/phase6-teardown.ts --yes   # campaigns first, then events (eventId is Restrict)
npx tsx scripts/qa/phase4-teardown.ts --yes
npx tsx scripts/qa/phase4-restore.ts
rm -rf public/uploads/documents/rsvp          # invitee uploads are left on disk on purpose
```

Delete the `appBaseUrl` settings row too if you added one.

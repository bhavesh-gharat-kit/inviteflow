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

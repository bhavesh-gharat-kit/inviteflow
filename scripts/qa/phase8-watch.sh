#!/bin/sh
# scripts/qa/phase8-watch.sh — poll the real mailbox until a bounce turns up.
#
#   sh scripts/qa/phase8-watch.sh [interval_seconds] [iterations]
#
# A DSN for a recipient rejected at RCPT time arrives in seconds. A relay that
# instead queues and retries can take hours, and a final bounce up to several
# days — so this is a watch, not a test. phase8-check.ts --live-only is what
# reports on what arrived.
set -eu
INTERVAL="${1:-300}"
ITERATIONS="${2:-12}"
i=0
while [ "$i" -lt "$ITERATIONS" ]; do
  i=$((i + 1))
  printf '\n=== %s (poll %d/%d) ===\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$i" "$ITERATIONS"
  npx tsx -e "
    import('dotenv/config').then(async () => {
      const { pollBounces, describePoll } = await import('./src/lib/bounces/poller.ts')
      const r = await pollBounces({ budgetMs: 60000 })
      console.log(describePoll(r))
      process.exit(0)
    })
  " 2>&1 | grep -v 'npm notice' || true
  [ "$i" -lt "$ITERATIONS" ] && sleep "$INTERVAL"
done

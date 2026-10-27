/**
 * scripts/worker.ts — the VPS runner.  `npm run worker`
 *
 * A thin loop around dispatchChunk(). It contains no sending logic of its own —
 * that all lives in lib/sending/dispatcher.ts, which /api/cron/dispatch calls
 * the same way. The only difference between "sending on a VPS" and "sending on
 * Vercel" is who calls the function and with what time budget.
 *
 * Run it under pm2 or systemd:
 *
 *   pm2 start npm --name inviteflow-worker -- run worker
 *   systemd:  ExecStart=/usr/bin/npm run worker     Restart=always
 *
 * Shutdown: on SIGTERM (what pm2 and systemd send) the current message is
 * allowed to finish and be recorded, every other claim this chunk holds is
 * released back to PENDING, and the process exits. Nothing is left CLAIMED, so
 * a redeploy does not have to wait out the 10-minute stale-claim window. A
 * second signal exits immediately.
 *
 * Environment:
 *   WORKER_CHUNK_MS   wall-clock budget per chunk (default 60000). The plan's
 *                     "budgetMs = Infinity" would work, but a bounded chunk
 *                     means the stale-claim reclaim, the rate budget and any
 *                     changed settings are re-read roughly once a minute.
 *   WORKER_IDLE_MS    pause when the queue is empty (default 5000)
 *   SEQUENCE_INTERVAL_MS  how often the follow-up evaluator runs (default 60000).
 *                     It only ENQUEUES; the dispatcher in this same loop sends.
 *   BOUNCE_INTERVAL_MS    how often the IMAP bounce poller runs (default 300000,
 *                     i.e. 5 minutes). A bounce arrives minutes to hours after
 *                     the send, so polling faster buys nothing and just adds
 *                     IMAP logins. Switched off entirely unless
 *                     Settings → Bounce handling says otherwise.
 */
import 'dotenv/config'
import { prisma } from '@/lib/prisma'
import { describeDispatch, dispatchChunk, type DispatchResult } from '@/lib/sending/dispatcher'
import { getThrottle, staleClaimMinutes } from '@/lib/sending/throttle'
import { describeSequenceRun, runSequences } from '@/lib/sequences/evaluator'
import { describePoll, pollBounces } from '@/lib/bounces/poller'

function envInt(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

const CHUNK_MS = envInt('WORKER_CHUNK_MS', 60_000)
const IDLE_MS = envInt('WORKER_IDLE_MS', 5_000)
const SEQUENCE_MS = envInt('SEQUENCE_INTERVAL_MS', 60_000)
const BOUNCE_MS = envInt('BOUNCE_INTERVAL_MS', 300_000)
/** Bounded so a backlog of bounce reports can never starve the sender. */
const BOUNCE_BUDGET_MS = 25_000
/** The evaluator is quick; this just bounds a pathological backlog so dispatch is never starved. */
const SEQUENCE_BUDGET_MS = 20_000
/** Longest pause between chunks, so a settings change is picked up promptly. */
const MAX_WAIT_MS = 60_000
const SMTP_BACKOFF_MS = 30_000

const abort = { aborted: false }
let shuttingDown = false

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Sleep in slices, so a signal during an idle pause is acted on at once. */
async function idle(ms: number): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end && !shuttingDown) {
    await sleep(Math.min(250, end - Date.now()))
  }
}

/** How long to wait before the next chunk, given why this one stopped. */
function waitAfter(result: DispatchResult): number {
  switch (result.stop) {
    case 'budget-exhausted':
    case 'chunk-complete':
      // There is more work and the queue is moving — go straight back in.
      return 0
    case 'queue-empty':
    case 'no-active-campaigns':
      return IDLE_MS
    case 'quiet-hours':
    case 'hourly-cap':
    case 'daily-cap': {
      if (!result.retryAt) return MAX_WAIT_MS
      const until = new Date(result.retryAt).getTime() - Date.now()
      return Math.max(IDLE_MS, Math.min(MAX_WAIT_MS, until))
    }
    case 'smtp-error':
      return SMTP_BACKOFF_MS
    case 'aborted':
      return 0
  }
}

function onSignal(signal: string): void {
  if (shuttingDown) {
    console.warn(`[worker] second ${signal} — exiting now`)
    process.exit(1)
  }
  shuttingDown = true
  abort.aborted = true
  console.info(`[worker] ${signal} — finishing the current message, releasing the rest of the claim, then exiting`)
}

async function main(): Promise<void> {
  process.on('SIGTERM', () => onSignal('SIGTERM'))
  process.on('SIGINT', () => onSignal('SIGINT'))

  const throttle = await getThrottle()
  console.info(
    [
      `[worker] started pid=${process.pid} chunk=${CHUNK_MS}ms idle=${IDLE_MS}ms`,
      `delay=${throttle.delayMs}ms batch=${throttle.batchSize}`,
      `caps=${throttle.maxPerHour}/h ${throttle.maxPerDay}/d domain=${throttle.perDomainPerMinute}/min`,
      `quiet=${throttle.quietHours ? `${throttle.quietHours.start}-${throttle.quietHours.end}` : 'off'}`,
      `tz=${throttle.timezone} testMode=${throttle.testMode ? 'ON' : 'off'}`,
      `staleClaim=${staleClaimMinutes()}min`,
    ].join(' ')
  )

  let quietLogged = ''
  let lastSequenceRun = 0
  // Deliberately not 0: the first dispatch should start immediately on boot,
  // and a mailbox poll a few seconds later costs nothing.
  let lastBouncePoll = 0
  let bounceQuietLogged = ''

  while (!shuttingDown) {
    // The second loop: decide who is owed a follow-up and enqueue it, so the
    // dispatch below can pick it up in the same pass. Same function the
    // /api/cron/sequences route calls; a failure here must not stop sending.
    if (Date.now() - lastSequenceRun >= SEQUENCE_MS) {
      lastSequenceRun = Date.now()
      try {
        const run = await runSequences({ budgetMs: SEQUENCE_BUDGET_MS })
        if (run.enrolled + run.examined + run.stoppedBySweep + run.errors > 0) console.info(`[worker] ${describeSequenceRun(run)}`)
      } catch (err) {
        console.error('[worker] sequence evaluator threw:', err)
      }
    }

    // The third loop: read the mailbox for bounce reports. Like the evaluator
    // it does not send, and like the evaluator a failure here must never stop
    // sending — an unreachable IMAP server is not a reason to stop a campaign.
    if (Date.now() - lastBouncePoll >= BOUNCE_MS) {
      lastBouncePoll = Date.now()
      try {
        const poll = await pollBounces({ budgetMs: BOUNCE_BUDGET_MS, abort })
        // "disabled" and "nothing-new" are the steady states; printing them
        // every five minutes would bury everything else.
        const quiet = poll.stop === 'disabled' || poll.stop === 'nothing-new' || poll.stop === 'not-configured'
        if (!quiet || bounceQuietLogged !== poll.stop) {
          console.info(`[worker] ${describePoll(poll)}`)
          bounceQuietLogged = quiet ? poll.stop : ''
        }
      } catch (err) {
        console.error('[worker] bounce poller threw:', err)
      }
    }

    let result: DispatchResult
    try {
      result = await dispatchChunk({ budgetMs: CHUNK_MS, abort })
    } catch (err) {
      // dispatchChunk reports expected conditions as a stop reason, so landing
      // here means a bug or a dead database. Back off rather than hot-loop.
      console.error('[worker] dispatch threw:', err)
      await idle(SMTP_BACKOFF_MS)
      continue
    }

    // An idle queue would otherwise print the same line every few seconds.
    const quiet = result.stop === 'queue-empty' || result.stop === 'no-active-campaigns'
    if (!quiet || quietLogged !== result.stop) {
      console.info(`[worker] ${describeDispatch(result)}`)
      quietLogged = quiet ? result.stop : ''
    }
    for (const id of result.campaignsCompleted) console.info(`[worker] campaign ${id} is complete`)

    if (shuttingDown || result.stop === 'aborted') break
    const wait = waitAfter(result)
    if (wait > 0) await idle(wait)
  }

  console.info('[worker] stopped')
  await prisma.$disconnect()
}

main()
  .then(() => process.exit(0))
  .catch(async (err) => {
    console.error('[worker] fatal:', err)
    await prisma.$disconnect().catch(() => {})
    process.exit(1)
  })

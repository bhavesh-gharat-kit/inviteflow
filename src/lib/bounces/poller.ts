// lib/bounces/poller.ts — read the sending mailbox, record what bounced.
//
// The counterpart of lib/sending/dispatcher.ts, and deliberately the same
// shape: one function with a time budget, called by both runners
// (`scripts/worker.ts` and `/api/cron/bounces`), returning a summary rather
// than throwing. Nothing about "where am I running" leaks into it.
//
// ───────────────────────────────────────────────────────────────────────────
// Operational care taken, and why
// ───────────────────────────────────────────────────────────────────────────
//
// This process reads a mailbox a human also reads. So:
//
//   • Messages are fetched with BODY.PEEK (imapflow's default — checked, not
//     assumed), so polling never marks anyone's mail as read.
//   • Nothing is deleted, ever. Moving processed reports to another folder is
//     opt-in and, if it fails, is logged and ignored — the UID cursor is what
//     prevents re-reading, so moving is tidiness and not correctness.
//   • The cursor is (UIDVALIDITY, UID). IMAP UIDs are only meaningful inside a
//     UIDVALIDITY generation: when a server rebuilds a folder it bumps
//     UIDVALIDITY and renumbers everything. Storing the UID alone would mean
//     that after a restore the poller either re-reads the whole folder or —
//     much worse — skips every new message forever because the stored UID is
//     higher than anything that now exists. A change resets the cursor and says
//     so loudly.
//   • Every message is recorded, including the ones that could not be parsed,
//     so "the poller saw 40 messages and understood 31" is a database question
//     rather than something you have to have been watching the logs to know.

import { ImapFlow } from 'imapflow'
import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/settings'
import { BounceType } from '@prisma/client'
import { parseBounce } from '@/lib/bounces/parse'
import { auditPollRun, getBounceThresholds, recordReportedBounce, recordUnreadable, type RecordContext } from '@/lib/bounces/service'

/** Messages fetched per round trip. Small: a bounce can carry the whole original. */
const FETCH_BATCH = 25
/** Refuse to load a single message bigger than this — a bounce is never 10 MB. */
const MAX_MESSAGE_BYTES = 2_000_000

export type PollStop =
  | 'disabled' // the setting is off
  | 'not-configured' // no IMAP host / user / password
  | 'nothing-new' // connected, nothing above the cursor
  | 'done' // everything new was read
  | 'batch-limit' // stopped at bounceMaxPerRun; more is waiting
  | 'budget-exhausted' // ran out of time; more is waiting
  | 'imap-error'

export interface PollResult {
  stop: PollStop
  mailbox: string | null
  /** Messages fetched and parsed. */
  examined: number
  /** Of those, the ones that looked like a report of some kind. */
  reports: number
  recorded: number
  duplicates: number
  hard: number
  soft: number
  autoReplies: number
  unreadable: number
  /** Addresses added to the suppression list by this run. */
  suppressed: number
  /** Reports that could not be tied to a send strongly enough to act on. */
  needsReview: number
  error?: string
  /** True when the folder was renumbered and the cursor had to be reset. */
  cursorReset?: boolean
}

export interface PollOptions {
  budgetMs?: number
  /** Overrides the bounceMaxPerRun setting. Used by the QA harness. */
  limit?: number
  abort?: { aborted: boolean }
}

interface ImapConfig {
  host: string
  port: number
  secure: boolean
  user: string
  password: string
  mailbox: string
  processedFolder: string
}

export async function getImapConfig(): Promise<ImapConfig> {
  const [host, port, secure, user, password, mailbox, processedFolder] = await Promise.all([
    getSetting('imapHost'),
    getSetting('imapPort'),
    getSetting('imapSecure'),
    getSetting('imapUser'),
    getSetting('imapPassword'),
    getSetting('imapMailbox'),
    getSetting('imapProcessedFolder'),
  ])
  return {
    host: host.trim(),
    port: port || 993,
    secure,
    user: user.trim(),
    password,
    mailbox: mailbox.trim() || 'INBOX',
    processedFolder: processedFolder.trim(),
  }
}

/** The cursor key. Changing mailbox or account starts a fresh cursor. */
export function cursorKey(config: Pick<ImapConfig, 'host' | 'user' | 'mailbox'>): string {
  return `${config.user.toLowerCase()}@${config.host.toLowerCase()}/${config.mailbox}`.slice(0, 190)
}

function emptyResult(stop: PollStop, mailbox: string | null, error?: string): PollResult {
  return {
    stop,
    mailbox,
    examined: 0,
    reports: 0,
    recorded: 0,
    duplicates: 0,
    hard: 0,
    soft: 0,
    autoReplies: 0,
    unreadable: 0,
    suppressed: 0,
    needsReview: 0,
    ...(error ? { error } : {}),
  }
}

/** Never contains the password, whatever the IMAP library put in the error. */
function describeImapError(err: unknown, password: string): string {
  let text = err instanceof Error ? `${err.message}${(err as { code?: string }).code ? ` [${(err as { code?: string }).code}]` : ''}` : String(err)
  if (password && text.includes(password)) text = text.split(password).join('***')
  return text.slice(0, 500)
}

/**
 * Read one chunk of the mailbox.
 *
 * Returns a summary for any outcome that is simply "the world is like this"
 * (switched off, not configured, nothing new, the server refused us) and only
 * propagates a genuinely unexpected failure. The runners treat every stop
 * reason as normal, exactly as they do for the dispatcher.
 */
export async function pollBounces(options: PollOptions = {}): Promise<PollResult> {
  const budgetMs = options.budgetMs ?? 30_000
  const deadline = Date.now() + budgetMs

  const enabled = await getSetting('bouncePollEnabled')
  const config = await getImapConfig()
  const key = config.host && config.user ? cursorKey(config) : null

  if (!enabled) return emptyResult('disabled', key)
  if (!config.host || !config.user || !config.password) {
    return emptyResult('not-configured', key, 'IMAP host, username and password are all required (Settings → Bounce handling).')
  }

  // A blank or zero setting means "unset", not "read nothing", so it falls back
  // to the shipped default rather than silently disabling the poller.
  const limit = options.limit ?? ((await getSetting('bounceMaxPerRun')) || 200)
  const thresholds = await getBounceThresholds()
  const result = emptyResult('done', key)

  // The addresses that are *ours*, so the text scraper never mistakes the
  // sender of a bounce for the recipient that failed.
  const fromEmail = (await getSetting('mailFromEmail')).trim().toLowerCase()
  const ownAddresses = [config.user.toLowerCase(), fromEmail].filter(Boolean)

  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.password },
    // The library's own logging is chatty and would print message contents;
    // this module logs its own single summary line instead.
    logger: false,
    // A dead mail host must not hold a serverless invocation open to its limit.
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 60_000,
    disableAutoIdle: true,
    clientInfo: { name: 'InviteFlow', version: '1' },
  })

  // A connection-level error with no listener would be an unhandled 'error'
  // event and take the worker process down.
  client.on('error', (err) => console.error('[bounces] IMAP connection error:', describeImapError(err, config.password)))

  const cursor = await prisma.mailboxCursor.upsert({
    where: { mailbox: key! },
    create: { mailbox: key! },
    update: {},
  })

  let lastUid = Number(cursor.lastUid)
  let highestDone = lastUid
  let stop: PollStop = 'done'
  let fatal: string | undefined
  /** Set once the folder is open. Null means we never got that far. */
  let observedUidValidity: bigint | null = null

  try {
    await client.connect()
    const lock = await client.getMailboxLock(config.mailbox)
    try {
      const box = client.mailbox
      if (!box || typeof box === 'boolean') throw new Error(`mailbox ${config.mailbox} could not be opened`)

      // ─── UIDVALIDITY: has the folder been renumbered under us? ────────────
      const uidValidity = box.uidValidity
      observedUidValidity = uidValidity
      if (cursor.uidValidity !== null && cursor.uidValidity !== uidValidity) {
        console.warn(
          `[bounces] ${key}: UIDVALIDITY changed ${cursor.uidValidity} → ${uidValidity}. The folder was renumbered, so the stored UID means nothing now; starting again from the beginning. Already-recorded bounces are deduplicated by fingerprint, so this re-read costs time, not data.`
        )
        lastUid = 0
        highestDone = 0
        result.cursorReset = true
      }

      // ─── what is new? ─────────────────────────────────────────────────────
      // `n:*` is an IMAP range, and a server answers it with the last message
      // even when its UID is below n — so the result is filtered rather than
      // trusted.
      const found = await client.search({ uid: `${lastUid + 1}:*` }, { uid: true })
      const uids = (Array.isArray(found) ? found : []).filter((uid) => uid > lastUid).sort((a, b) => a - b)

      if (uids.length === 0) {
        stop = 'nothing-new'
      } else {
        const take = uids.slice(0, limit)
        if (take.length < uids.length) stop = 'batch-limit'
        const processed: number[] = []

        for (let i = 0; i < take.length; i += FETCH_BATCH) {
          if (options.abort?.aborted) {
            stop = 'budget-exhausted'
            break
          }
          if (Date.now() >= deadline) {
            stop = 'budget-exhausted'
            break
          }
          const slice = take.slice(i, i + FETCH_BATCH)

          for await (const msg of client.fetch(
            slice.join(','),
            { uid: true, source: { maxLength: MAX_MESSAGE_BYTES }, internalDate: true },
            { uid: true }
          )) {
            if (!msg.source) {
              // Nothing to parse. Still count it and move the cursor on, or the
              // poller would stall on this UID forever.
              result.examined++
              highestDone = Math.max(highestDone, msg.uid)
              continue
            }

            const ctx: RecordContext = { mailbox: key!, uid: msg.uid, uidValidity }
            try {
              const report = await parseBounce(msg.source, ownAddresses)
              result.examined++
              if (report.isReport) result.reports++

              if (report.recipients.length === 0) {
                if (report.format === 'auto') result.autoReplies++
                else if (report.isReport) result.unreadable++
                // An ordinary reply from a human is left entirely alone: not
                // recorded, not moved, not flagged. Only reports are logged.
                if (report.isReport) {
                  const outcome = await recordUnreadable(report, ctx)
                  if (outcome.kind === 'recorded') result.recorded++
                  else if (outcome.kind === 'duplicate') result.duplicates++
                }
              } else {
                for (const recipient of report.recipients) {
                  const outcome = await recordReportedBounce(report, recipient, ctx, thresholds)
                  if (outcome.kind === 'duplicate') {
                    result.duplicates++
                    continue
                  }
                  if (outcome.kind === 'ignored') continue
                  result.recorded++
                  if (outcome.type === BounceType.HARD) result.hard++
                  else if (outcome.type === BounceType.SOFT) result.soft++
                  if (outcome.suppressed) result.suppressed++
                  if (outcome.matchedBy === 'RECIPIENT' || outcome.matchedBy === 'NONE') result.needsReview++
                  console.info(
                    `[bounces] ${outcome.type} ${outcome.email} (${recipient.statusCode ?? recipient.smtpCode ?? 'no code'}, matched by ${outcome.matchedBy}): ${
                      outcome.suppressed ? 'SUPPRESSED' : 'recorded'
                    } — ${outcome.reason}`
                  )
                }
                if (report.isReport) processed.push(msg.uid)
              }

              highestDone = Math.max(highestDone, msg.uid)
            } catch (err) {
              // A database failure on one message must not advance the cursor
              // past it: stop here and let the next run retry from this UID.
              fatal = describeImapError(err, config.password)
              console.error(`[bounces] UID ${msg.uid} could not be recorded, stopping this pass: ${fatal}`)
              stop = 'imap-error'
              break
            }
          }
          if (stop === 'imap-error') break
        }

        // ─── optional tidying ─────────────────────────────────────────────
        if (config.processedFolder && processed.length > 0) {
          try {
            await client.messageMove(processed.join(','), config.processedFolder, { uid: true })
          } catch (err) {
            console.warn(
              `[bounces] could not move ${processed.length} processed report(s) to "${config.processedFolder}": ${describeImapError(err, config.password)}. The cursor has advanced, so they will not be read again.`
            )
          }
        }
      }
    } finally {
      lock.release()
    }
  } catch (err) {
    stop = 'imap-error'
    fatal = describeImapError(err, config.password)
    console.error(`[bounces] poll failed: ${fatal}`)
  } finally {
    // logout() is the polite close; close() is the one that always works.
    try {
      await client.logout()
    } catch {
      client.close()
    }
  }

  // ─── save the cursor ─────────────────────────────────────────────────────
  // Written even on failure: the messages that WERE handled must not be read
  // again, and the error belongs on the row where the UI can see it.
  await prisma.mailboxCursor
    .update({
      where: { mailbox: key! },
      data: {
        // Recorded the first time the folder opens, and updated when the server
        // renumbers it. Left alone when the connection never got that far, so a
        // network blip does not look like a renumbering on the next run.
        ...(observedUidValidity === null ? {} : { uidValidity: observedUidValidity }),
        lastUid: BigInt(Math.max(highestDone, 0)),
        lastPolledAt: new Date(),
        lastError: fatal ?? null,
        messagesSeen: { increment: result.examined },
        bouncesFound: { increment: result.hard + result.soft },
      },
    })
    .catch((err) => console.error('[bounces] cursor could not be saved:', err))

  result.stop = stop
  if (fatal) result.error = fatal
  await auditPollRun({
    mailbox: key!,
    examined: result.examined,
    bounces: result.hard + result.soft,
    suppressed: result.suppressed,
    hard: result.hard,
    soft: result.soft,
  })
  return result
}

/** One log line. Mirrors describeDispatch / describeSequenceRun. */
export function describePoll(r: PollResult): string {
  const bits = [
    `bounce poll ${r.stop}`,
    r.mailbox ? `mailbox=${r.mailbox}` : null,
    r.examined > 0 ? `examined=${r.examined}` : null,
    r.reports > 0 ? `reports=${r.reports}` : null,
    r.hard > 0 ? `hard=${r.hard}` : null,
    r.soft > 0 ? `soft=${r.soft}` : null,
    r.suppressed > 0 ? `SUPPRESSED=${r.suppressed}` : null,
    r.needsReview > 0 ? `needsReview=${r.needsReview}` : null,
    r.autoReplies > 0 ? `autoReplies=${r.autoReplies}` : null,
    r.unreadable > 0 ? `unreadable=${r.unreadable}` : null,
    r.duplicates > 0 ? `alreadySeen=${r.duplicates}` : null,
    r.cursorReset ? 'CURSOR-RESET' : null,
    r.error ? `error="${r.error}"` : null,
  ]
  return bits.filter(Boolean).join(' ')
}

/**
 * scripts/qa/phase8-check.ts — the phase 8 acceptance checks.
 *
 *   node scripts/qa/smtp-sink.mjs 2525 /tmp/sink.log &
 *   npx tsx scripts/qa/phase8-check.ts
 *   npx tsx scripts/qa/phase8-check.ts --live-only   # just read the real mailbox
 *   npx tsx scripts/qa/phase8-check.ts --save        # keep real reports as fixtures
 *
 * What is REAL in this run and what is not — because that is the whole value of
 * the file:
 *
 *   REAL  the dispatcher, so the Message-IDs under test are the ones a campaign
 *         actually puts in a header
 *   REAL  the IMAP server. Every report is APPENDed to a folder on
 *         mail.kumarinfotech.com and then read back by the poller over IMAP,
 *         UID cursor and all. Nothing is handed to the parser directly.
 *   REAL  the database: suppression, the soft-bounce tally, and the second
 *         campaign that has to skip the suppressed address.
 *   SINK  outbound SMTP goes to a local sink, so no mail leaves the machine.
 *   SYNTHETIC  the bounce messages themselves. Their formats are modelled, not
 *         captured — see src/lib/bounces/fixtures.ts. The separate
 *         `--live-only` pass is what reads reports real mail servers sent,
 *         produced by `phase8-setup.ts --send`.
 *
 * Reports are appended to a dedicated folder (`INBOX.inviteflow-qa`), created
 * if needed and left behind for inspection. The real INBOX is never written to.
 */
import 'dotenv/config'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ImapFlow } from 'imapflow'
import { BounceMatch, BounceType, MessageStatus, PrismaClient } from '@prisma/client'
import { invalidateSettings } from '@/lib/settings'
import { launchCampaign } from '@/lib/campaigns/service'
import { describeDispatch, dispatchChunk } from '@/lib/sending/dispatcher'
import { describePoll, getImapConfig, pollBounces } from '@/lib/bounces/poller'
import { parseBounce } from '@/lib/bounces/parse'
import { buildSmtpMessageId } from '@/lib/bounces/message-id'

const prisma = new PrismaClient()

const QA_FOLDER = process.env.QA_IMAP_FOLDER ?? 'INBOX.inviteflow-qa'
const LIST_NAME = 'QA — phase 8 bounce pipeline'
const TEMPLATE_NAME = 'QA — phase 8 plain'
const FIXTURE_DIR = join(process.cwd(), 'src/lib/bounces/fixtures')

let passed = 0
let failed = 0

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed++
    console.log(`  ✔ ${label}${detail ? ` — ${detail}` : ''}`)
  } else {
    failed++
    console.log(`  ✖ ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

function equal(label: string, actual: unknown, expected: unknown): void {
  check(label, actual === expected, `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`)
}

const section = (title: string) => console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 66 - title.length))}`)

// ---------------------------------------------------------------------------
// Settings: point SMTP at the local sink, leave IMAP alone (it must be real)
// ---------------------------------------------------------------------------

const SINK_SETTINGS: Record<string, string> = {
  smtpHost: '127.0.0.1',
  smtpPort: '2525',
  smtpSecure: 'false',
  smtpUser: 'qa-sink',
  smtpPassword: 'qa-sink-password',
  mailFromName: 'InviteFlow QA',
  // The Message-ID's right-hand side is taken from this address's domain, and
  // has to be a real-looking domain for buildSmtpMessageId to produce one.
  mailFromEmail: 'qa@kumarinfotech.com',
  mailReplyTo: '',
  sendTestMode: 'false',
  sendDelayMs: '0',
  sendBatchSize: '50',
  sendMaxPerHour: '0',
  sendMaxPerDay: '0',
  sendPerDomainPerMinute: '0',
  // Not '': a blank DB value falls back to SEND_QUIET_HOURS in .env (the
  // documented DB > env > default order). Any non-range value disables it.
  sendQuietHours: 'off',
  bouncePollEnabled: 'true',
  imapMailbox: QA_FOLDER,
  bounceSoftThreshold: '4',
  bounceSoftWindowDays: '14',
}

async function withSettings<T>(overrides: Record<string, string>, body: () => Promise<T>): Promise<T> {
  const keys = Object.keys(overrides)
  const before = await prisma.setting.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } })
  const had = new Map(before.map((r) => [r.key, r.value]))
  for (const [key, value] of Object.entries(overrides)) {
    await prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } })
  }
  invalidateSettings()
  try {
    return await body()
  } finally {
    // Keys that did not exist are deleted rather than frozen at a QA value, so
    // the env/default takes over again.
    await prisma.setting.deleteMany({ where: { key: { in: keys.filter((k) => !had.has(k)) } } })
    for (const [key, value] of had) await prisma.setting.update({ where: { key }, data: { value } })
    invalidateSettings()
    console.log('\n[qa] settings restored')
  }
}

// ---------------------------------------------------------------------------
// Report builders — the Message-ID is the REAL one from the sent message
// ---------------------------------------------------------------------------

const crlf = (lines: string[]) => Buffer.from(lines.join('\r\n'), 'utf8')

function dsn(options: {
  recipient: string
  status: string
  diagnostic: string
  messageId: string | null
  headerId?: number | null
  ownMessageId: string
  action?: string
}): Buffer {
  return crlf([
    'Return-Path: <>',
    'From: Mail Delivery System <MAILER-DAEMON@mail.kumarinfotech.com>',
    'To: info@batchly.kumarinfotech.com',
    'Subject: Undelivered Mail Returned to Sender',
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${options.ownMessageId}>`,
    'Auto-Submitted: auto-replied',
    'MIME-Version: 1.0',
    'Content-Type: multipart/report; report-type=delivery-status; boundary="QA1"',
    '',
    '--QA1',
    'Content-Type: text/plain; charset=us-ascii',
    '',
    `<${options.recipient}>: ${options.diagnostic}`,
    '',
    '--QA1',
    'Content-Type: message/delivery-status',
    '',
    'Reporting-MTA: dns; mail.kumarinfotech.com',
    '',
    `Final-Recipient: rfc822; ${options.recipient}`,
    `Action: ${options.action ?? 'failed'}`,
    `Status: ${options.status}`,
    `Diagnostic-Code: smtp; ${options.diagnostic}`,
    '',
    '--QA1',
    'Content-Type: message/rfc822-headers',
    '',
    'From: InviteFlow QA <qa@kumarinfotech.com>',
    `To: ${options.recipient}`,
    'Subject: QA phase 8',
    ...(options.messageId ? [`Message-ID: <${options.messageId}>`] : []),
    ...(options.headerId !== null && options.headerId !== undefined ? [`X-InviteFlow-Message: ${options.headerId}`] : []),
    '',
    '--QA1--',
    '',
  ])
}

function autoReply(ownMessageId: string): Buffer {
  return crlf([
    'Return-Path: <principal@qa.example.test>',
    'From: Principal <principal@qa.example.test>',
    'To: info@batchly.kumarinfotech.com',
    'Subject: Automatic reply: QA phase 8',
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${ownMessageId}>`,
    'Auto-Submitted: auto-replied',
    'X-Auto-Response-Suppress: All',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'I am out of the office until 5 November.',
    '',
  ])
}

// ---------------------------------------------------------------------------
// IMAP helpers
// ---------------------------------------------------------------------------

async function connect(): Promise<ImapFlow> {
  const config = await getImapConfig()
  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.password },
    logger: false,
    connectionTimeout: 20_000,
  })
  client.on('error', (err) => console.error('[qa] imap error:', err instanceof Error ? err.message : err))
  await client.connect()
  return client
}

async function ensureFolder(client: ImapFlow): Promise<void> {
  const existing = await client.list()
  if (existing.some((b) => b.path === QA_FOLDER)) return
  await client.mailboxCreate(QA_FOLDER)
  console.log(`[qa] created IMAP folder ${QA_FOLDER}`)
}

/** Put a report in the QA folder, as if a mail server had delivered it there. */
async function appendReport(client: ImapFlow, raw: Buffer, label: string): Promise<void> {
  const res = await client.append(QA_FOLDER, raw, ['\\Recent'], new Date())
  console.log(`  → appended ${label}${res && res.uid ? ` as UID ${res.uid}` : ''}`)
}

async function clearFolder(client: ImapFlow): Promise<void> {
  const lock = await client.getMailboxLock(QA_FOLDER)
  try {
    const box = client.mailbox
    if (box && typeof box !== 'boolean' && box.exists > 0) {
      await client.messageDelete('1:*')
      console.log(`[qa] emptied ${QA_FOLDER} (${box.exists} message(s))`)
    }
  } finally {
    lock.release()
  }
}

// ---------------------------------------------------------------------------
// Fixtures in the database
// ---------------------------------------------------------------------------

interface Fixtures {
  listId: string
  campaignId: string
  messages: { id: number; email: string; smtpMessageId: string | null }[]
}

async function buildFixtures(adminId: string, label: string, emails: string[]): Promise<Fixtures> {
  const list = await prisma.contactList.upsert({
    where: { name: LIST_NAME },
    create: { name: LIST_NAME, description: 'Phase 8 bounce pipeline fixtures. Safe to delete.' },
    update: {},
  })
  await prisma.contact.createMany({
    skipDuplicates: true,
    data: emails.map((email, i) => ({ email, name: `Bounce QA ${i + 1}`, organisation: `QA Org ${i + 1}`, source: 'qa-phase8-pipeline' })),
  })
  const contacts = await prisma.contact.findMany({ where: { email: { in: emails } }, select: { id: true } })
  await prisma.contactListMember.createMany({
    skipDuplicates: true,
    data: contacts.map((c) => ({ listId: list.id, contactId: c.id })),
  })

  const template = await prisma.template.upsert({
    where: { name: TEMPLATE_NAME },
    create: {
      name: TEMPLATE_NAME,
      subject: 'QA phase 8',
      htmlBody: '<p>Hello {{contact.organisation|there}}. <a href="{{unsubscribe_url}}">Unsubscribe</a></p>',
      textBody: 'Hello {{contact.organisation|there}}.\nUnsubscribe: {{unsubscribe_url}}\n',
      variables: [],
      updatedById: adminId,
    },
    update: {},
  })

  const campaign = await prisma.campaign.create({
    data: { name: `QA phase 8 — ${label}`, templateId: template.id, createdById: adminId, lists: { create: [{ listId: list.id }] } },
    select: { id: true },
  })

  return { listId: list.id, campaignId: campaign.id, messages: [] }
}

async function sendCampaign(adminId: string, campaignId: string, expected: number) {
  const launched = await launchCampaign(adminId, campaignId, expected, new Request('http://localhost/qa'))
  const result = await dispatchChunk({ budgetMs: 60_000, campaignId })
  console.log(`  dispatch: enqueued=${launched.enqueued} ${describeDispatch(result)}`)
  return prisma.message.findMany({
    where: { campaignId },
    select: { id: true, email: true, status: true, smtpMessageId: true, error: true },
    orderBy: { id: 'asc' },
  })
}

// ---------------------------------------------------------------------------
// The live pass — what real mail servers actually sent back
// ---------------------------------------------------------------------------

async function liveMailboxPass(save: boolean): Promise<void> {
  section('LIVE: reading the real mailbox for real bounce reports')
  const config = await getImapConfig()
  console.log(`mailbox ${config.user}@${config.host}/${config.mailbox}`)

  const before = await prisma.bounce.count()
  const result = await pollBounces({ budgetMs: 60_000 })
  console.log(`\n${describePoll(result)}\n`)
  const after = await prisma.bounce.count()

  if (result.stop === 'imap-error') {
    check('the real mailbox could be read', false, result.error)
    return
  }
  check('the poller reached the real mailbox', result.stop !== 'not-configured' && result.stop !== 'disabled', `stop=${result.stop}`)

  const rows = await prisma.bounce.findMany({
    orderBy: { createdAt: 'desc' },
    take: 25,
    select: {
      email: true,
      type: true,
      matchedBy: true,
      statusCode: true,
      format: true,
      suppressed: true,
      diagnostic: true,
      subject: true,
      sourceUid: true,
    },
  })

  if (after === before) {
    console.log('No new bounce reports were in the mailbox on this pass.')
    console.log('A DSN arrives minutes after a rejection at RCPT time, but a relay that queues')
    console.log('and retries can take hours, and a final bounce up to several days. Re-run this')
    console.log('with --live-only later; nothing is lost by waiting.')
  } else {
    console.log(`${after - before} new bounce row(s):`)
    for (const r of rows.slice(0, after - before)) {
      console.log(`  ${r.type.padEnd(10)} ${r.email || '(no recipient)'}`)
      console.log(`     format=${r.format} status=${r.statusCode ?? '-'} matchedBy=${r.matchedBy} suppressed=${r.suppressed}`)
      console.log(`     subject: ${(r.subject ?? '').slice(0, 90)}`)
      console.log(`     ${(r.diagnostic ?? '').slice(0, 160)}`)
    }
  }

  if (save && after > before) {
    mkdirSync(FIXTURE_DIR, { recursive: true })
    console.log(`\n(--save) Raw sources are not retained by the poller, so nothing was written to`)
    console.log(`${FIXTURE_DIR}. Use --live-only with a folder you control to capture sources.`)
  }
}

/**
 * Read the real mailbox WITHOUT recording anything, and print what the parser
 * makes of each message. This is the honest "what did it catch and what did it
 * miss" pass: it reports the parser's verdict on genuine traffic, and it can
 * save each source as a fixture.
 */
async function inspectRealMailbox(save: boolean): Promise<void> {
  section('LIVE: what the parser makes of every message in the real mailbox')
  const config = await getImapConfig()
  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.password },
    logger: false,
  })
  client.on('error', () => {})
  await client.connect()
  const lock = await client.getMailboxLock('INBOX')
  try {
    const box = client.mailbox
    if (!box || typeof box === 'boolean') return
    console.log(`INBOX holds ${box.exists} message(s)`)
    if (box.exists === 0) {
      lock.release()
      await client.logout()
      return
    }
    if (save) mkdirSync(FIXTURE_DIR, { recursive: true })

    for await (const msg of client.fetch('1:*', { uid: true, source: true, internalDate: true }, { uid: false })) {
      if (!msg.source) continue
      const report = await parseBounce(msg.source, [config.user.toLowerCase()])
      console.log(`\n  UID ${msg.uid} (${msg.source.length} bytes)`)
      console.log(`    subject:   ${(report.subject ?? '').slice(0, 90)}`)
      console.log(`    verdict:   format=${report.format} isReport=${report.isReport}`)
      console.log(`    note:      ${report.note}`)
      console.log(`    our msgid: ${report.ourMessageId ?? '-'}  headerId: ${report.headerMessageId ?? '-'}`)
      for (const r of report.recipients) {
        console.log(`    recipient: ${r.email} action=${r.action ?? '-'} status=${r.statusCode ?? '-'} smtp=${r.smtpCode ?? '-'}`)
        console.log(`               ${(r.diagnostic ?? '').slice(0, 140)}`)
      }
      if (save) {
        const file = join(FIXTURE_DIR, `real-${report.format}-uid${msg.uid}.eml`)
        writeFileSync(file, msg.source)
        console.log(`    saved:     ${file}`)
      }
    }
  } finally {
    lock.release()
    await client.logout().catch(() => client.close())
  }
}

// ---------------------------------------------------------------------------
// The pipeline pass — real dispatcher, real IMAP, synthetic reports
// ---------------------------------------------------------------------------

async function pipelinePass(adminId: string): Promise<void> {
  const client = await connect()
  await ensureFolder(client)
  await clearFolder(client)

  const emails = [
    'qa8-hard@example.test',
    'qa8-soft@example.test',
    'qa8-forged-victim@example.test',
    'qa8-autoreply@example.test',
    'qa8-weak@example.test',
  ]

  section('1. send a campaign through the real dispatcher (SMTP → local sink)')
  const first = await buildFixtures(adminId, 'first', emails)
  const sent = await sendCampaign(adminId, first.campaignId, emails.length)
  for (const m of sent) console.log(`    #${m.id} ${m.status} ${m.email} id=${m.smtpMessageId ?? '(none)'}`)

  const byEmail = new Map(sent.map((m) => [m.email, m]))
  const hard = byEmail.get('qa8-hard@example.test')!
  const soft = byEmail.get('qa8-soft@example.test')!
  const weak = byEmail.get('qa8-weak@example.test')!

  check('every message was sent', sent.every((m) => m.status === MessageStatus.SENT), sent.map((m) => m.status).join(','))
  check('every sent message carries a signed Message-ID', sent.every((m) => m.smtpMessageId?.startsWith('if1.')), hard.smtpMessageId ?? 'none')
  equal('the Message-ID encodes the row id', hard.smtpMessageId, buildSmtpMessageId(hard.id, 'qa@kumarinfotech.com'))

  // ─────────────────────────────────────────────────────────────────────────
  section('2. a hard bounce, appended to a real IMAP folder and read back')
  await appendReport(
    client,
    dsn({
      recipient: hard.email,
      status: '5.1.1',
      diagnostic: '550 5.1.1 <qa8-hard@example.test>: Recipient address rejected: User unknown in virtual mailbox table',
      messageId: hard.smtpMessageId,
      headerId: hard.id,
      ownMessageId: `qa-hard-${Date.now()}@mail.kumarinfotech.com`,
    }),
    'hard bounce (5.1.1)'
  )

  let poll = await pollBounces({ budgetMs: 45_000 })
  console.log(`  ${describePoll(poll)}`)
  equal('one hard bounce was recorded', poll.hard, 1)
  equal('and it suppressed one address', poll.suppressed, 1)

  const hardRow = await prisma.bounce.findFirst({ where: { email: hard.email }, orderBy: { createdAt: 'desc' } })
  equal('classified HARD', hardRow?.type, BounceType.HARD)
  equal('correlated by the signed Message-ID', hardRow?.matchedBy, BounceMatch.MESSAGE_ID)
  equal('linked to the right message row', hardRow?.messageId, hard.id)
  equal('and to the right campaign', hardRow?.campaignId, first.campaignId)
  check('the address is on the suppression list as BOUNCED',
    (await prisma.suppression.findUnique({ where: { email: hard.email } }))?.reason === 'BOUNCED')
  const stamped = await prisma.message.findUnique({ where: { id: hard.id }, select: { status: true, bouncedAt: true, bounceType: true } })
  equal('the message is stamped as bounced', stamped?.bounceType, BounceType.HARD)
  equal('but its status stays SENT (the server did accept it)', stamped?.status, MessageStatus.SENT)

  // ─────────────────────────────────────────────────────────────────────────
  section('3. re-reading the folder records nothing twice')
  const countBefore = await prisma.bounce.count()
  poll = await pollBounces({ budgetMs: 45_000 })
  console.log(`  ${describePoll(poll)}`)
  equal('nothing new on the second pass', await prisma.bounce.count(), countBefore)
  equal('because the UID cursor had moved', poll.stop, 'nothing-new')

  // The stronger form of the same check: force a re-read of the same UIDs.
  const config = await getImapConfig()
  const key = `${config.user.toLowerCase()}@${config.host.toLowerCase()}/${QA_FOLDER}`
  await prisma.mailboxCursor.update({ where: { mailbox: key }, data: { lastUid: BigInt(0) } })
  poll = await pollBounces({ budgetMs: 45_000 })
  console.log(`  cursor reset, re-read: ${describePoll(poll)}`)
  equal('re-reading the same messages records no duplicate rows', await prisma.bounce.count(), countBefore)
  check('and they are counted as already seen', poll.duplicates > 0, `duplicates=${poll.duplicates}`)

  // ─────────────────────────────────────────────────────────────────────────
  section('4. a later campaign skips the suppressed address')
  const second = await prisma.campaign.create({
    data: {
      name: 'QA phase 8 — second campaign',
      templateId: (await prisma.template.findUniqueOrThrow({ where: { name: TEMPLATE_NAME }, select: { id: true } })).id,
      createdById: adminId,
      lists: { create: [{ listId: first.listId }] },
    },
    select: { id: true },
  })
  // launchCampaign's own audience filter excludes suppressed addresses at
  // enqueue time, so the confirmed count is the remaining four.
  // Taken from the preview rather than hardcoded, so this assertion reports the
  // skip it is actually testing instead of failing on an arithmetic mismatch.
  const { buildPreview } = await import('@/lib/campaigns/service')
  const preview = await buildPreview(second.id)
  equal('the preview already excludes the suppressed address', preview.audience.eligible, emails.length - 1)
  const secondMessages = await sendCampaign(adminId, second.id, preview.audience.eligible)
  const toHard = secondMessages.find((m) => m.email === hard.email)
  check('the hard-bounced address was not even enqueued', toHard === undefined, toHard ? `found as ${toHard.status}` : 'absent from the queue')
  equal('and the other four went out', secondMessages.filter((m) => m.status === MessageStatus.SENT).length, 4)

  // ─────────────────────────────────────────────────────────────────────────
  section('5. soft bounces: counted, and suppressed only on repetition')
  // Four separate reports for the same address, each a distinct bounce email.
  for (let i = 1; i <= 4; i++) {
    await appendReport(
      client,
      dsn({
        recipient: soft.email,
        status: '4.2.2',
        diagnostic: '452 4.2.2 Mailbox full, try again later',
        messageId: soft.smtpMessageId,
        headerId: soft.id,
        ownMessageId: `qa-soft-${i}-${Date.now()}@mail.kumarinfotech.com`,
      }),
      `soft bounce ${i} of 4`
    )
    poll = await pollBounces({ budgetMs: 45_000 })
    const suppressed = await prisma.suppression.findUnique({ where: { email: soft.email } })
    if (i < 4) {
      check(`soft bounce ${i}: recorded, address still mailable`, suppressed === null, `suppressed=${suppressed !== null}`)
    } else {
      check('soft bounce 4 reaches the threshold and suppresses', suppressed?.reason === 'BOUNCED', `suppressed=${suppressed !== null}`)
    }
  }
  const softRows = await prisma.bounce.findMany({ where: { email: soft.email }, orderBy: { createdAt: 'asc' }, select: { softCount: true, suppressed: true, type: true } })
  equal('four soft rows exist', softRows.length, 4)
  check('each one carries its running tally', softRows.every((r, i) => r.softCount === i + 1), softRows.map((r) => r.softCount).join(','))
  check('only the last one suppressed', softRows.filter((r) => r.suppressed).length === 1)
  check('all four are SOFT, none HARD', softRows.every((r) => r.type === BounceType.SOFT))

  // ─────────────────────────────────────────────────────────────────────────
  section('6. a forged report cannot suppress an address')
  // Shaped exactly like the real one, naming a real contact, but the HMAC tag
  // is wrong and the header id belongs to a different recipient.
  await appendReport(
    client,
    dsn({
      recipient: 'qa8-forged-victim@example.test',
      status: '5.1.1',
      diagnostic: '550 5.1.1 User unknown',
      messageId: `if1.${hard.id}.AAAAAAAAAAAA`, // right id, wrong tag
      headerId: hard.id, // and a header id whose message went to someone else
      ownMessageId: `qa-forged-${Date.now()}@attacker.example.com`,
    }),
    'forged hard bounce naming a real contact'
  )
  poll = await pollBounces({ budgetMs: 45_000 })
  console.log(`  ${describePoll(poll)}`)
  const victim = await prisma.suppression.findUnique({ where: { email: 'qa8-forged-victim@example.test' } })
  check('the named address was NOT suppressed', victim === null, victim ? `suppressed as ${victim.reason}` : 'still mailable')
  const forgedRow = await prisma.bounce.findFirst({ where: { email: 'qa8-forged-victim@example.test' }, orderBy: { createdAt: 'desc' } })
  check('but the report was recorded for review', forgedRow !== null)
  check('with a weak match, not a strong one',
    forgedRow?.matchedBy === BounceMatch.RECIPIENT || forgedRow?.matchedBy === BounceMatch.NONE,
    `matchedBy=${forgedRow?.matchedBy}`)
  equal('and marked unsuppressed', forgedRow?.suppressed, false)

  // ─────────────────────────────────────────────────────────────────────────
  section('7. an out-of-office is not a bounce')
  await appendReport(client, autoReply(`qa-oof-${Date.now()}@qa.example.test`), 'out-of-office auto-reply')
  poll = await pollBounces({ budgetMs: 45_000 })
  console.log(`  ${describePoll(poll)}`)
  equal('counted as an auto-reply', poll.autoReplies, 1)
  equal('no hard bounce', poll.hard, 0)
  equal('no soft bounce', poll.soft, 0)
  equal('nothing suppressed', poll.suppressed, 0)

  // ─────────────────────────────────────────────────────────────────────────
  section('8. a weak match is recorded but never acted on')
  await appendReport(
    client,
    dsn({
      recipient: weak.email,
      status: '5.1.1',
      diagnostic: '550 5.1.1 No such user here',
      messageId: null, // no quoted Message-ID at all
      headerId: null,
      ownMessageId: `qa-weak-${Date.now()}@mail.kumarinfotech.com`,
    }),
    'hard bounce with no quoted original'
  )
  poll = await pollBounces({ budgetMs: 45_000 })
  console.log(`  ${describePoll(poll)}`)
  const weakRow = await prisma.bounce.findFirst({ where: { email: weak.email }, orderBy: { createdAt: 'desc' } })
  equal('matched by address only', weakRow?.matchedBy, BounceMatch.RECIPIENT)
  equal('classified HARD on its own merits', weakRow?.type, BounceType.HARD)
  equal('but not suppressed', weakRow?.suppressed, false)
  check('and the address is still mailable', (await prisma.suppression.findUnique({ where: { email: weak.email } })) === null)
  check('the reason says why', (weakRow?.diagnostic ?? '').includes('forged'), weakRow?.diagnostic?.slice(-120))

  // ─────────────────────────────────────────────────────────────────────────
  section('9. UIDVALIDITY change resets the cursor instead of skipping mail')
  await prisma.mailboxCursor.update({ where: { mailbox: key }, data: { uidValidity: BigInt(999_999_999), lastUid: BigInt(9_999_999) } })
  poll = await pollBounces({ budgetMs: 45_000 })
  console.log(`  ${describePoll(poll)}`)
  check('the renumbering was detected', poll.cursorReset === true)
  check('and nothing was recorded twice', poll.duplicates > 0, `duplicates=${poll.duplicates}`)

  await client.logout().catch(() => client.close())
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const liveOnly = process.argv.includes('--live-only')
  const save = process.argv.includes('--save')

  if (liveOnly) {
    await inspectRealMailbox(save)
    await liveMailboxPass(save)
  } else {
    const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' }, select: { id: true } })
    await withSettings(SINK_SETTINGS, () => pipelinePass(admin.id))
    await inspectRealMailbox(save)
  }

  console.log(`\n${'═'.repeat(72)}`)
  console.log(`${passed} passed, ${failed} failed`)
  console.log('═'.repeat(72))
  await prisma.$disconnect()
  process.exit(failed > 0 ? 1 : 0)
}

main().catch(async (err) => {
  console.error(err)
  await prisma.$disconnect()
  process.exit(1)
})

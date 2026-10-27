/**
 * scripts/qa/phase8-setup.ts — send real mail to real dead addresses, so the
 * bounce parser can be tested against what real mail servers actually send.
 *
 *   npx tsx scripts/qa/phase8-setup.ts            # create the fixtures, send nothing
 *   npx tsx scripts/qa/phase8-setup.ts --send     # launch and dispatch for real
 *
 * ⚠ `--send` sends genuine email through mail.kumarinfotech.com, with test mode
 * OFF for the duration. That is the entire point — a parser verified only
 * against DSNs someone wrote by hand is verified against that person's idea of
 * a DSN, not against Google's, Microsoft's and Exim's. It is bounded and
 * deliberate:
 *
 *   • every recipient is an address that cannot belong to a person: a random
 *     local part at a domain whose operator rejects unknown recipients
 *   • the set is a handful of messages, not a campaign
 *   • test mode is restored afterwards, whatever happens
 *
 * The addresses span the formats worth having in a corpus: Google, Microsoft
 * and Yahoo each write a different report, a domain with no MX gives a DNS
 * failure rather than a mailbox failure, and the sending domain itself shows
 * what the local server does.
 *
 * Then: `npx tsx scripts/qa/phase8-check.ts` once the reports have arrived
 * (minutes for a rejection at RCPT time, up to a few days for a retried one).
 */
import 'dotenv/config'
import { randomBytes } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { launchCampaign } from '@/lib/campaigns/service'
import { dispatchChunk, describeDispatch } from '@/lib/sending/dispatcher'

const prisma = new PrismaClient()

const LIST_NAME = 'QA — phase 8 bounces'
const TEMPLATE_NAME = 'QA — phase 8 bounce probe'
const CAMPAIGN_PREFIX = 'QA phase 8 bounce probe'

/** A local part no human could own, different on every run so nothing is cached. */
const nonce = () => `qa-bounce-${randomBytes(5).toString('hex')}`

interface Target {
  email: string
  why: string
}

function targets(): Target[] {
  return [
    { email: `${nonce()}@gmail.com`, why: 'Google — rejects unknown recipients; its own NDR wording' },
    { email: `${nonce()}@outlook.com`, why: 'Microsoft — a different NDR format again' },
    { email: `${nonce()}@yahoo.com`, why: 'Yahoo — a third wording' },
    { email: `${nonce()}@kumarinfotech.com`, why: 'the sending domain itself — what the local Exim says' },
    {
      email: `${nonce()}@no-mx-${randomBytes(4).toString('hex')}.kumarinfotech.com`,
      why: 'a subdomain with no MX — a DNS/routing failure (5.4.x / 5.1.2), not a mailbox failure',
    },
  ]
}

const HTML = `<html><body>
<p>Hello {{contact.organisation|there}},</p>
<p>This message exists only to produce a bounce report, so that InviteFlow's
bounce parser can be tested against what real mail servers send. Nobody is
expected to read it.</p>
<p><a href="{{unsubscribe_url}}">Unsubscribe</a></p>
</body></html>`

const TEXT = `Hello {{contact.organisation|there}},

This message exists only to produce a bounce report. Nobody is expected to read it.

Unsubscribe: {{unsubscribe_url}}
`

async function main(): Promise<void> {
  const send = process.argv.includes('--send')
  const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' }, select: { id: true } })

  const list = await prisma.contactList.upsert({
    where: { name: LIST_NAME },
    create: { name: LIST_NAME, description: 'Dead addresses used to collect real bounce reports. Safe to delete.' },
    update: {},
  })

  const chosen = targets()
  await prisma.contact.createMany({
    skipDuplicates: true,
    data: chosen.map((t, i) => ({
      email: t.email,
      name: `Bounce probe ${i + 1}`,
      organisation: `Bounce Probe ${i + 1}`,
      source: 'qa-phase8',
    })),
  })
  const rows = await prisma.contact.findMany({ where: { email: { in: chosen.map((t) => t.email) } }, select: { id: true, email: true } })
  // Only this run's contacts go in the list, so an earlier run's addresses are
  // not mailed a second time.
  await prisma.contactListMember.deleteMany({ where: { listId: list.id } })
  await prisma.contactListMember.createMany({ skipDuplicates: true, data: rows.map((r) => ({ listId: list.id, contactId: r.id })) })

  const template = await prisma.template.upsert({
    where: { name: TEMPLATE_NAME },
    create: {
      name: TEMPLATE_NAME,
      subject: 'InviteFlow bounce probe — please ignore',
      htmlBody: HTML,
      textBody: TEXT,
      variables: [],
      updatedById: admin.id,
    },
    update: { htmlBody: HTML, textBody: TEXT },
  })

  const campaign = await prisma.campaign.create({
    data: {
      name: `${CAMPAIGN_PREFIX} ${new Date().toISOString().slice(0, 16)}`,
      templateId: template.id,
      createdById: admin.id,
      lists: { create: [{ listId: list.id }] },
      // One per 2s: five messages, and the local server is not hurried.
      throttleOverrides: { delayMs: 2000 },
    },
    select: { id: true, name: true },
  })

  console.info(`LIST_ID=${list.id}`)
  console.info(`CAMPAIGN_ID=${campaign.id}`)
  console.info('')
  console.info('Recipients:')
  for (const t of chosen) console.info(`  ${t.email.padEnd(58)} ${t.why}`)
  console.info('')

  if (!send) {
    console.info('Nothing sent. Re-run with --send to launch it and dispatch for real.')
    await prisma.$disconnect()
    return
  }

  // ─── test mode off, and quiet hours out of the way, for these five only ──
  // Both are restored in the `finally`, including when the dispatch throws.
  // Quiet hours exist so a campaign does not arrive at 03:00; five messages to
  // addresses that cannot be read by anyone is not what that protects against.
  const OVERRIDDEN = ['sendTestMode', 'sendQuietHours'] as const
  const previous = new Map<string, string | null>()
  for (const key of OVERRIDDEN) {
    const row = await prisma.setting.findUnique({ where: { key }, select: { value: true } })
    previous.set(key, row?.value ?? null)
  }
  const { invalidateSettings } = await import('@/lib/settings')
  const restore = async () => {
    for (const key of OVERRIDDEN) {
      const was = previous.get(key) ?? null
      if (was === null) await prisma.setting.deleteMany({ where: { key } })
      else await prisma.setting.update({ where: { key }, data: { value: was } })
    }
    invalidateSettings()
    console.info('[setup] sendTestMode and sendQuietHours restored to what they were')
  }

  try {
    for (const [key, value] of [
      ['sendTestMode', 'false'],
      ['sendQuietHours', ''], // blank disables the window
    ] as const) {
      await prisma.setting.upsert({
        where: { key },
        create: { key, value, updatedById: admin.id },
        update: { value, updatedById: admin.id },
      })
    }
    invalidateSettings()
    console.info('[setup] sendTestMode is OFF and quiet hours are suspended — these messages go to the real (dead) addresses')

    const launched = await launchCampaign(admin.id, campaign.id, chosen.length, new Request('http://localhost/qa'))
    console.info(`[setup] launched: ${launched.enqueued} message(s) queued, status ${launched.status}`)

    const result = await dispatchChunk({ budgetMs: 120_000, campaignId: campaign.id })
    console.info(`[setup] ${describeDispatch(result)}`)
  } finally {
    await restore()
  }

  const messages = await prisma.message.findMany({
    where: { campaignId: campaign.id },
    select: { id: true, email: true, status: true, smtpMessageId: true, error: true },
    orderBy: { id: 'asc' },
  })
  console.info('')
  console.info('Messages, with the Message-ID a bounce report will quote back:')
  for (const m of messages) {
    console.info(`  #${m.id} ${m.status.padEnd(7)} ${m.email}`)
    console.info(`      Message-ID: ${m.smtpMessageId ? `<${m.smtpMessageId}>` : '(none — no signing secret?)'}`)
    if (m.error) console.info(`      error: ${m.error}`)
  }
  console.info('')
  console.info('A message marked FAILED was rejected during the SMTP session — the mail server')
  console.info('never accepted it, so there is no bounce report to expect for that one. The')
  console.info('reports come back for the ones marked SENT.')
  console.info('')
  console.info('Next:  npx tsx scripts/qa/phase8-check.ts')

  await prisma.$disconnect()
}

main().catch(async (err) => {
  console.error(err)
  await prisma.$disconnect()
  process.exit(1)
})

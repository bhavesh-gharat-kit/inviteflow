/**
 * scripts/qa/phase4-setup.ts — builds the phase-4 acceptance fixtures.
 *
 * Creates (idempotently) a 200-contact list, a plain template with no
 * event/RSVP tags, and a campaign; points the SMTP settings at a local sink and
 * relaxes the throttle so the queue mechanics can be exercised in seconds. The
 * previous DB settings are saved to a file so phase4-restore.ts can put them back.
 *
 *   npx tsx scripts/qa/phase4-setup.ts [--contacts 200] [--launch] [--delay 0]
 */
import 'dotenv/config'
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { launchCampaign, buildPreview } from '@/lib/campaigns/service'
import { invalidateSettings } from '@/lib/settings'

const prisma = new PrismaClient()

const LIST_NAME = 'QA — phase 4 send test'
const TEMPLATE_NAME = 'QA — phase 4 plain'
/** Where the pre-QA settings are parked. Override with QA_SETTINGS_BACKUP. */
const SETTINGS_BACKUP = process.env.QA_SETTINGS_BACKUP ?? join(tmpdir(), 'inviteflow-qa-settings-backup.json')

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  return i !== -1 ? (process.argv[i + 1] ?? fallback) : fallback
}

const QA_SETTINGS: Record<string, string> = {
  smtpHost: '127.0.0.1',
  smtpPort: '2525',
  smtpSecure: 'false',
  // Non-blank on purpose: a blank DB value falls back to the env var, so the
  // only way to point the app at an auth-less sink would be to clear SMTP_USER
  // in the environment too. The sink accepts any credentials instead.
  smtpUser: 'qa-sink',
  smtpPassword: 'qa-sink-password',
  mailFromName: 'InviteFlow QA',
  mailFromEmail: 'qa@example.test',
  mailReplyTo: '',
  sendTestMode: process.argv.includes('--test-mode') ? 'true' : 'false',
  sendTestEmails: 'sink-test@example.test, sink-test2@example.test',
  sendDelayMs: arg('delay', '0'),
  sendBatchSize: arg('batch', '25'),
  sendMaxPerHour: arg('hour', '100000'),
  sendMaxPerDay: '1000000',
  sendQuietHours: '',
  sendPerDomainPerMinute: '100000',
  sendMaxAttempts: '3',
}

async function main() {
  const contacts = Number(arg('contacts', '200'))

  // ── settings: back up whatever is in the DB, then apply the QA values ──
  // Write-once: a second run must not back up the QA values over the real ones.
  if (!existsSync(SETTINGS_BACKUP)) {
    const before = await prisma.setting.findMany({ where: { key: { in: Object.keys(QA_SETTINGS) } } })
    writeFileSync(SETTINGS_BACKUP, JSON.stringify({ rows: before, keys: Object.keys(QA_SETTINGS) }, null, 2))
  }
  for (const [key, value] of Object.entries(QA_SETTINGS)) {
    await prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } })
  }
  invalidateSettings()
  console.log(`settings: ${Object.keys(QA_SETTINGS).length} keys pointed at the local sink (backup: ${SETTINGS_BACKUP})`)

  const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' }, select: { id: true } })

  // ── list + contacts ──
  const list = await prisma.contactList.upsert({
    where: { name: LIST_NAME },
    create: { name: LIST_NAME, description: 'Fixtures for the phase 4 queue tests. Safe to delete.' },
    update: {},
  })
  const emails = Array.from({ length: contacts }, (_, i) => `qa-send-${String(i + 1).padStart(4, '0')}@example.test`)
  await prisma.contact.createMany({
    skipDuplicates: true,
    data: emails.map((email, i) => ({
      email,
      name: `QA Contact ${i + 1}`,
      organisation: `QA Institute ${i + 1}`,
      city: 'Pune',
      state: 'Maharashtra',
      type: 'Coaching Center',
      source: 'qa-phase4',
    })),
  })
  const rows = await prisma.contact.findMany({ where: { email: { in: emails } }, select: { id: true } })
  await prisma.contactListMember.createMany({
    skipDuplicates: true,
    data: rows.map((r) => ({ listId: list.id, contactId: r.id })),
  })
  console.log(`list "${LIST_NAME}": ${rows.length} contacts`)

  // ── template: no event / rsvp / unsubscribe tags, so nothing renders empty ──
  const template = await prisma.template.upsert({
    where: { name: TEMPLATE_NAME },
    create: {
      name: TEMPLATE_NAME,
      subject: 'Phase 4 queue test for {{contact.organisation|your institute}}',
      htmlBody: '<p>Dear {{contact.organisation|Team}},</p><p>This is a phase 4 queue test to {{contact.email}} in {{contact.city|your city}}.</p>',
      textBody: 'Dear {{contact.organisation|Team}},\n\nThis is a phase 4 queue test to {{contact.email}} in {{contact.city|your city}}.\n',
      variables: ['contact.city', 'contact.email', 'contact.organisation'],
    },
    update: {},
  })

  // ── campaign ──
  const name = `QA phase 4 — ${new Date().toISOString().replace(/[:.]/g, '-')}`
  const campaign = await prisma.campaign.create({
    data: {
      name,
      templateId: template.id,
      status: 'DRAFT',
      createdById: admin.id,
      fromEmail: 'qa@example.test',
      fromName: 'InviteFlow QA',
      lists: { create: [{ listId: list.id }] },
    },
  })

  const preview = await buildPreview(campaign.id)
  console.log(`campaign ${campaign.id} "${name}"`)
  console.log(`  eligible=${preview.audience.eligible} dropped=${JSON.stringify(preview.audience.dropped)}`)
  console.log(`  blockers=${JSON.stringify(preview.blockers)}`)
  console.log(`  estimate=${preview.estimate.finishesAt?.toISOString() ?? 'n/a'} ratePerHour=${preview.estimate.ratePerHour}`)

  if (process.argv.includes('--launch')) {
    if (preview.blockers.length > 0) throw new Error('refusing to launch: ' + preview.blockers.map((b) => b.message).join('; '))
    const res = await launchCampaign(admin.id, campaign.id, preview.audience.eligible, new Request('http://localhost/qa'))
    console.log(`  launched: ${res.enqueued} enqueued, status ${res.status}`)
  }

  console.log(`CAMPAIGN_ID=${campaign.id}`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

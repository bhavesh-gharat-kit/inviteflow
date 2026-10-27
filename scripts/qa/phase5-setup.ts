/**
 * scripts/qa/phase5-setup.ts — fixtures for the phase 5 (tracking + unsubscribe) checks.
 *
 * Creates a small list, a template whose HTML has every kind of link the rewriter
 * must treat differently (tracked http(s), mailto, tel, anchor, the unsubscribe
 * link), and a campaign over that list. Run phase4-setup.ts once first: it points
 * the SMTP settings at the local sink (and phase4-restore.ts puts them back).
 *
 *   npx tsx scripts/qa/phase5-setup.ts [--contacts 5] [--launch]
 *
 * Prints CAMPAIGN_ID=… for phase5-check.ts. Run it a second time to get a second
 * campaign over the same list — that is the "a later campaign skips the
 * unsubscribed address" check.
 */
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { launchCampaign, buildPreview } from '@/lib/campaigns/service'

const prisma = new PrismaClient()

const LIST_NAME = 'QA — phase 5 tracking'
const TEMPLATE_NAME = 'QA — phase 5 links'

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  return i !== -1 ? (process.argv[i + 1] ?? fallback) : fallback
}

export const HTML = `<html><body>
<p>Dear {{contact.organisation|Team}},</p>
<p><a href="https://example.com/offer?a=1&amp;b=2">Offer</a> ·
<a href='https://example.org/second'>Second</a> ·
<a href="https://example.com/offer?a=1&amp;b=2">Offer again</a></p>
<p><a href="mailto:hello@example.test">Mail us</a> · <a href="tel:+911234567890">Call</a> · <a href="#top">Top</a></p>
<p><a href="{{unsubscribe_url}}">Unsubscribe</a></p>
</body></html>`

const TEXT = `Dear {{contact.organisation|Team}},

Offer: https://example.com/offer?a=1&b=2
Unsubscribe: {{unsubscribe_url}}
`

async function main() {
  const contacts = Number(arg('contacts', '5'))
  const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' }, select: { id: true } })

  const list = await prisma.contactList.upsert({
    where: { name: LIST_NAME },
    create: { name: LIST_NAME, description: 'Fixtures for the phase 5 tracking tests. Safe to delete.' },
    update: {},
  })
  const emails = Array.from({ length: contacts }, (_, i) => `qa-track-${String(i + 1).padStart(4, '0')}@example.test`)
  await prisma.contact.createMany({
    skipDuplicates: true,
    data: emails.map((email, i) => ({ email, name: `Track ${i + 1}`, organisation: `Track Institute ${i + 1}`, city: 'Pune', source: 'qa-phase5' })),
  })
  const rows = await prisma.contact.findMany({ where: { email: { in: emails } }, select: { id: true } })
  await prisma.contactListMember.createMany({ skipDuplicates: true, data: rows.map((r) => ({ listId: list.id, contactId: r.id })) })

  const template = await prisma.template.upsert({
    where: { name: TEMPLATE_NAME },
    create: {
      name: TEMPLATE_NAME,
      subject: 'Phase 5 tracking test for {{contact.organisation|your institute}}',
      htmlBody: HTML,
      textBody: TEXT,
      variables: ['contact.organisation', 'unsubscribe_url'],
    },
    update: { htmlBody: HTML, textBody: TEXT },
  })

  const campaign = await prisma.campaign.create({
    data: {
      name: `QA phase 5 — ${new Date().toISOString().replace(/[:.]/g, '-')}`,
      templateId: template.id,
      status: 'DRAFT',
      createdById: admin.id,
      fromEmail: 'qa@example.test',
      fromName: 'InviteFlow QA',
      lists: { create: [{ listId: list.id }] },
    },
  })
  const preview = await buildPreview(campaign.id)
  console.log(`eligible=${preview.audience.eligible} dropped=${JSON.stringify(preview.audience.dropped)} blockers=${JSON.stringify(preview.blockers)}`)
  console.log(`warnings=${JSON.stringify(preview.warnings.map((w) => w.message))}`)

  if (process.argv.includes('--launch')) {
    if (preview.blockers.length > 0) throw new Error('refusing to launch: ' + preview.blockers.map((b) => b.message).join('; '))
    const res = await launchCampaign(admin.id, campaign.id, preview.audience.eligible, new Request('http://localhost/qa'))
    console.log(`launched: ${res.enqueued} enqueued, status ${res.status}`)
  }
  console.log(`CAMPAIGN_ID=${campaign.id}`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

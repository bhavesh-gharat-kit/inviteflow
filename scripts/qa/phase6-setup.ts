/**
 * scripts/qa/phase6-setup.ts — fixtures for the phase 6 (events + RSVP) checks.
 *
 * Creates an event with a capacity, a deadline and a four-field response form;
 * a small contact list; an invitation template that uses {{event.*}} and
 * {{rsvp_url}}; and a campaign with the event attached. Run phase4-setup.ts
 * once first — it points the SMTP settings at the local sink, and
 * phase4-restore.ts puts them back.
 *
 *   npx tsx scripts/qa/phase6-setup.ts [--contacts 5] [--capacity 2] [--launch]
 *   npx tsx scripts/qa/phase6-setup.ts --deadline-past      # the closed-form check
 *
 * Prints EVENT_ID=… and CAMPAIGN_ID=… for phase6-check.ts.
 */
import 'dotenv/config'
import { PrismaClient, type Prisma } from '@prisma/client'
import { buildPreview, launchCampaign } from '@/lib/campaigns/service'
import { starterForm } from '@/lib/events/form-schema'

const prisma = new PrismaClient()

const LIST_NAME = 'QA — phase 6 RSVP'
const TEMPLATE_NAME = 'QA — phase 6 invitation'

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  return i !== -1 ? (process.argv[i + 1] ?? fallback) : fallback
}

const HTML = `<html><body>
<p>Dear {{contact.organisation|Team}},</p>
<p>You are invited to <strong>{{event.name}}</strong> on {{event.startsAt}} at {{event.venue|our campus}}.</p>
<p><a href="{{rsvp_url}}">Accept or decline here</a></p>
<p><a href="https://example.com/details">Event details</a></p>
<p><a href="{{unsubscribe_url}}">Unsubscribe</a></p>
</body></html>`

const TEXT = `Dear {{contact.organisation|Team}},

You are invited to {{event.name}} on {{event.startsAt}} at {{event.venue|our campus}}.

Respond:     {{rsvp_url}}
Unsubscribe: {{unsubscribe_url}}
`

async function main() {
  const contacts = Number(arg('contacts', '5'))
  const capacity = Number(arg('capacity', '2'))
  const deadlinePast = process.argv.includes('--deadline-past')
  const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' }, select: { id: true } })

  const startsAt = new Date(Date.now() + 30 * 24 * 60 * 60_000)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')

  const event = await prisma.event.create({
    data: {
      name: `QA Hackathon ${stamp}`,
      slug: `qa-hackathon-${stamp.toLowerCase()}`,
      type: 'HACKATHON',
      description: 'Fixture event for the phase 6 acceptance checks.\nSafe to delete.',
      startsAt,
      endsAt: new Date(startsAt.getTime() + 8 * 60 * 60_000),
      venue: 'Kumarinfotech Campus, Hall 1',
      city: 'Pune',
      capacity,
      // In the past on purpose for the "the form is closed" check.
      registrationDeadline: deadlinePast ? new Date(Date.now() - 60_000) : new Date(startsAt.getTime() - 24 * 60 * 60_000),
      formSchema: starterForm('HACKATHON') as unknown as Prisma.InputJsonValue,
      createdById: admin.id,
    },
  })
  console.log(`event: "${event.name}" capacity=${capacity} deadline=${event.registrationDeadline?.toISOString()}`)

  const list = await prisma.contactList.upsert({
    where: { name: LIST_NAME },
    create: { name: LIST_NAME, description: 'Fixtures for the phase 6 RSVP tests. Safe to delete.' },
    update: {},
  })
  const emails = Array.from({ length: contacts }, (_, i) => `qa-rsvp-${String(i + 1).padStart(4, '0')}@example.test`)
  await prisma.contact.createMany({
    skipDuplicates: true,
    data: emails.map((email, i) => ({
      email,
      name: `Coordinator ${i + 1}`,
      organisation: `QA College ${i + 1}`,
      city: 'Pune',
      source: 'qa-phase6',
    })),
  })
  const rows = await prisma.contact.findMany({ where: { email: { in: emails } }, select: { id: true } })
  await prisma.contactListMember.createMany({
    skipDuplicates: true,
    data: rows.map((r) => ({ listId: list.id, contactId: r.id })),
  })
  console.log(`list: "${list.name}" with ${rows.length} contact(s)`)

  const template = await prisma.template.upsert({
    where: { name: TEMPLATE_NAME },
    create: {
      name: TEMPLATE_NAME,
      subject: 'You are invited: {{event.name}}',
      htmlBody: HTML,
      textBody: TEXT,
      variables: ['contact.organisation', 'event.name', 'event.startsAt', 'event.venue', 'rsvp_url', 'unsubscribe_url'],
    },
    update: { htmlBody: HTML, textBody: TEXT, subject: 'You are invited: {{event.name}}' },
  })

  const campaign = await prisma.campaign.create({
    data: {
      name: `QA phase 6 — ${stamp}`,
      templateId: template.id,
      eventId: event.id,
      status: 'DRAFT',
      createdById: admin.id,
      fromEmail: 'qa@example.test',
      fromName: 'InviteFlow QA',
      lists: { create: [{ listId: list.id }] },
    },
  })

  const preview = await buildPreview(campaign.id)
  console.log(`eligible=${preview.audience.eligible} blockers=${JSON.stringify(preview.blockers.map((b) => b.code))}`)
  console.log(`warnings=${JSON.stringify(preview.warnings.map((w) => w.message))}`)

  if (process.argv.includes('--launch')) {
    if (preview.blockers.length > 0) throw new Error('refusing to launch: ' + preview.blockers.map((b) => b.message).join('; '))
    const res = await launchCampaign(admin.id, campaign.id, preview.audience.eligible, new Request('http://localhost/qa'))
    console.log(`launched: ${res.enqueued} enqueued, status ${res.status}`)
  }

  console.log(`EVENT_ID=${event.id}`)
  console.log(`CAMPAIGN_ID=${campaign.id}`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

/**
 * scripts/qa/phase6-teardown.ts — remove everything phase6-setup.ts / phase6-check.ts created.
 *
 * Order matters: Campaign.eventId is Restrict, so the campaigns go first or the
 * event delete is refused. Invitations and RSVP responses cascade from the
 * event; an invitee's uploaded files cascade from the response row, but the
 * stored FILES are left on disk — the same choice the campaign-attachment
 * teardown makes, since a file is the record of what was submitted.
 * Audit-log rows are left alone: that log is append-only by design.
 * Does NOT touch settings — run phase4-restore.ts for that.
 *
 *   npx tsx scripts/qa/phase6-teardown.ts [--yes]
 */
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const campaigns = await prisma.campaign.findMany({ where: { name: { startsWith: 'QA phase 6' } }, select: { id: true } })
  const events = await prisma.event.findMany({ where: { name: { startsWith: 'QA Hackathon' } }, select: { id: true, name: true } })
  const contacts = await prisma.contact.count({ where: { source: 'qa-phase6' } })
  const invitations = await prisma.invitation.count({ where: { eventId: { in: events.map((e) => e.id) } } })

  console.log(`found ${campaigns.length} QA campaign(s), ${events.length} QA event(s), ${invitations} invitation(s), ${contacts} QA contact(s)`)
  if (!process.argv.includes('--yes')) {
    console.log('dry run — pass --yes to delete')
    return
  }

  const camps = await prisma.campaign.deleteMany({ where: { id: { in: campaigns.map((c) => c.id) } } })
  const evs = await prisma.event.deleteMany({ where: { id: { in: events.map((e) => e.id) } } })
  const toks = await prisma.unsubscribeToken.deleteMany({ where: { email: { startsWith: 'qa-rsvp-' } } })
  const cons = await prisma.contact.deleteMany({ where: { source: 'qa-phase6' } })
  const list = await prisma.contactList.deleteMany({ where: { name: 'QA — phase 6 RSVP' } })
  const tpl = await prisma.template.deleteMany({ where: { name: 'QA — phase 6 invitation' } })
  const rl = await prisma.rateLimit.deleteMany({})
  console.log(
    `deleted: ${camps.count} campaign(s), ${evs.count} event(s), ${toks.count} token(s), ` +
      `${cons.count} contact(s), ${list.count} list(s), ${tpl.count} template(s), ${rl.count} rate-limit row(s)`
  )
  console.log('uploaded RSVP files under public/uploads/documents/rsvp/ are left in place.')
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

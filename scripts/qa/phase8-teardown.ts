/**
 * scripts/qa/phase8-teardown.ts — remove what the phase 8 scripts created.
 *   npx tsx scripts/qa/phase8-teardown.ts [--yes] [--keep-probe]
 *
 * Covers both phase8-setup.ts (the real-mail bounce probes) and
 * phase8-check.ts (the pipeline fixtures). Does NOT touch settings — the check
 * restores those itself — and does not touch the append-only audit log.
 *
 * `--keep-probe` leaves the real-mail probe campaign and its contacts in place,
 * which is what you want while their bounce reports are still outstanding: the
 * poller needs those Message rows to correlate against, and deleting them turns
 * a strong MESSAGE_ID match into a weak one that suppresses nothing.
 *
 * The QA IMAP folder is NOT deleted. It is left for inspection; remove it from
 * a mail client, or with:
 *   npx tsx -e "import('./src/lib/bounces/poller.ts')" …   (or just use webmail)
 */
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const keepProbe = process.argv.includes('--keep-probe')
  const campaignNames = keepProbe ? ['QA phase 8 —'] : ['QA phase 8']
  const sources = keepProbe ? ['qa-phase8-pipeline'] : ['qa-phase8', 'qa-phase8-pipeline']

  const campaigns = await prisma.campaign.findMany({
    where: { OR: campaignNames.map((name) => ({ name: { startsWith: name } })) },
    select: { id: true, name: true },
  })
  const contacts = await prisma.contact.count({ where: { source: { in: sources } } })
  const bounces = await prisma.bounce.count()
  const cursors = await prisma.mailboxCursor.count({ where: { mailbox: { contains: 'inviteflow-qa' } } })

  console.log(`found ${campaigns.length} campaign(s), ${contacts} contact(s), ${bounces} bounce row(s), ${cursors} QA cursor(s)`)
  for (const c of campaigns) console.log(`  ${c.name}`)
  if (keepProbe) console.log('(--keep-probe: the real-mail probe campaign and its contacts are being kept)')
  if (!process.argv.includes('--yes')) return console.log('dry run — pass --yes to delete')

  const ids = campaigns.map((c) => c.id)
  // Bounces reference messages and campaigns with SetNull, so they survive a
  // campaign delete as orphans. Remove the QA ones explicitly.
  const bounceRows = await prisma.bounce.deleteMany({
    where: { OR: [{ campaignId: { in: ids } }, { email: { startsWith: 'qa8-' } }, { mailbox: { contains: 'inviteflow-qa' } }] },
  })
  const camps = await prisma.campaign.deleteMany({ where: { id: { in: ids } } })
  const toks = await prisma.unsubscribeToken.deleteMany({ where: { email: { startsWith: 'qa8-' } } })
  const sups = await prisma.suppression.deleteMany({ where: { OR: [{ email: { startsWith: 'qa8-' } }, { email: { startsWith: 'qa-bounce-' } }] } })
  const cons = await prisma.contact.deleteMany({ where: { source: { in: sources } } })
  // `campaigns: { none: {} }` matters under --keep-probe: the probe campaign is
  // still referencing its template and list, and deleting those would violate
  // the foreign key rather than cascade. Only the now-unreferenced ones go.
  const lists = await prisma.contactList.deleteMany({
    where: { name: { startsWith: 'QA — phase 8' }, campaigns: { none: {} } },
  })
  const tpl = await prisma.template.deleteMany({
    where: { name: { startsWith: 'QA — phase 8' }, campaigns: { none: {} } },
  })
  const curs = await prisma.mailboxCursor.deleteMany({ where: { mailbox: { contains: 'inviteflow-qa' } } })

  console.log(
    `deleted: ${camps.count} campaign(s), ${bounceRows.count} bounce(s), ${toks.count} token(s), ` +
      `${sups.count} suppression(s), ${cons.count} contact(s), ${lists.count} list(s), ${tpl.count} template(s), ${curs.count} cursor(s)`
  )
  console.log(`The IMAP folder INBOX.inviteflow-qa is left in place — delete it from a mail client if you want it gone.`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

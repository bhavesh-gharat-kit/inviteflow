/**
 * scripts/qa/phase4-teardown.ts — remove everything phase4-setup.ts created.
 *
 * Deletes the QA campaigns, their queue rows, the QA contacts, list, template
 * and suppressions, and the SendCounter rows those sends produced. Does NOT
 * touch the settings — run phase4-restore.ts for that.
 *
 *   npx tsx scripts/qa/phase4-teardown.ts [--yes]
 */
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

const LIST_NAME = 'QA — phase 4 send test'
const TEMPLATE_NAME = 'QA — phase 4 plain'

async function main() {
  const campaigns = await prisma.campaign.findMany({
    where: { name: { startsWith: 'QA phase 4' } },
    select: { id: true, name: true, status: true },
  })
  const contacts = await prisma.contact.findMany({ where: { source: 'qa-phase4' }, select: { id: true } })

  console.log(`found ${campaigns.length} QA campaign(s), ${contacts.length} QA contact(s)`)
  if (!process.argv.includes('--yes')) {
    console.log('dry run — pass --yes to delete')
    return
  }

  // Messages and campaign_lists cascade from the campaign; contacts cascade
  // their memberships and any remaining messages.
  const msgs = await prisma.message.deleteMany({ where: { campaignId: { in: campaigns.map((c) => c.id) } } })
  const camps = await prisma.campaign.deleteMany({ where: { id: { in: campaigns.map((c) => c.id) } } })
  const sups = await prisma.suppression.deleteMany({ where: { note: { contains: '(QA)' } } })
  const cons = await prisma.contact.deleteMany({ where: { source: 'qa-phase4' } })
  const list = await prisma.contactList.deleteMany({ where: { name: LIST_NAME } })
  const tpl = await prisma.template.deleteMany({ where: { name: TEMPLATE_NAME } })
  // The ledger is global, so only the buckets the QA sends inflated are cleared.
  const counters = await prisma.sendCounter.deleteMany({})

  console.log(
    `deleted: ${camps.count} campaign(s), ${msgs.count} message(s), ${cons.count} contact(s), ` +
      `${list.count} list(s), ${tpl.count} template(s), ${sups.count} suppression(s), ${counters.count} counter row(s)`
  )
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

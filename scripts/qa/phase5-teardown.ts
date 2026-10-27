/**
 * scripts/qa/phase5-teardown.ts — remove everything phase5-setup.ts / phase5-check.ts created.
 *
 * Campaigns (their messages, tracked links and clicks cascade), the QA
 * unsubscribe tokens (which deliberately outlive their message, so they are
 * deleted by address), the QA suppressions, contacts, list and template.
 * Audit-log rows are left alone: that log is append-only by design.
 * Does NOT touch settings — run phase4-restore.ts for that.
 *
 *   npx tsx scripts/qa/phase5-teardown.ts [--yes]
 */
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const campaigns = await prisma.campaign.findMany({ where: { name: { startsWith: 'QA phase 5' } }, select: { id: true } })
  const contacts = await prisma.contact.count({ where: { source: 'qa-phase5' } })
  console.log(`found ${campaigns.length} QA campaign(s), ${contacts} QA contact(s)`)
  if (!process.argv.includes('--yes')) {
    console.log('dry run — pass --yes to delete')
    return
  }
  const ids = campaigns.map((c) => c.id)
  const camps = await prisma.campaign.deleteMany({ where: { id: { in: ids } } })
  const toks = await prisma.unsubscribeToken.deleteMany({ where: { email: { startsWith: 'qa-track-' } } })
  const sups = await prisma.suppression.deleteMany({ where: { email: { startsWith: 'qa-track-' } } })
  const cons = await prisma.contact.deleteMany({ where: { source: 'qa-phase5' } })
  const list = await prisma.contactList.deleteMany({ where: { name: 'QA — phase 5 tracking' } })
  const tpl = await prisma.template.deleteMany({ where: { name: 'QA — phase 5 links' } })
  console.log(`deleted: ${camps.count} campaign(s), ${toks.count} token(s), ${sups.count} suppression(s), ${cons.count} contact(s), ${list.count} list(s), ${tpl.count} template(s)`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

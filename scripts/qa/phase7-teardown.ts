/**
 * scripts/qa/phase7-teardown.ts — remove what phase7-check.ts created.
 *   npx tsx scripts/qa/phase7-teardown.ts [--yes]
 * Does NOT touch settings (phase4-restore.ts) or the append-only audit log.
 */
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const seqs = await prisma.sequence.findMany({ where: { name: { startsWith: 'QA phase 7' } }, include: { steps: true } })
  const campaignIds = [
    ...(await prisma.campaign.findMany({ where: { name: { startsWith: 'QA phase 7' } }, select: { id: true } })).map((c) => c.id),
    ...seqs.flatMap((s) => s.steps.map((st) => st.campaignId).filter((x): x is string => !!x)),
  ]
  console.log(`found ${seqs.length} sequence(s), ${campaignIds.length} campaign(s), ${await prisma.contact.count({ where: { source: 'qa-phase7' } })} contact(s)`)
  if (!process.argv.includes('--yes')) return console.log('dry run — pass --yes to delete')
  await prisma.sequence.deleteMany({ where: { id: { in: seqs.map((s) => s.id) } } })
  const camps = await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } })
  const toks = await prisma.unsubscribeToken.deleteMany({ where: { email: { startsWith: 'qa-seq' } } })
  const sups = await prisma.suppression.deleteMany({ where: { email: { startsWith: 'qa-seq' } } })
  await prisma.event.deleteMany({ where: { name: 'QA phase 7 event' } })
  const cons = await prisma.contact.deleteMany({ where: { source: 'qa-phase7' } })
  const lists = await prisma.contactList.deleteMany({ where: { name: { startsWith: 'QA — phase 7' } } })
  const tpl = await prisma.template.deleteMany({ where: { name: { startsWith: 'QA — phase 7' } } })
  console.log(`deleted: ${camps.count} campaign(s), ${toks.count} token(s), ${sups.count} suppression(s), ${cons.count} contact(s), ${lists.count} list(s), ${tpl.count} template(s)`)
}

main().catch((e) => { console.error(e); process.exitCode = 1 }).finally(() => prisma.$disconnect())

/**
 * scripts/qa/phase4-control.ts — drive pause / resume / cancel from the CLI.
 *
 * Calls the same lib/campaigns/service.ts functions the API route calls, so the
 * queue behaviour under test is the real one.
 *
 *   npx tsx scripts/qa/phase4-control.ts <campaignId> pause|resume|cancel
 */
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { cancelCampaign, pauseCampaign, resumeCampaign } from '@/lib/campaigns/service'

const prisma = new PrismaClient()

async function main() {
  const [id, action] = process.argv.slice(2)
  if (!id || !['pause', 'resume', 'cancel'].includes(action)) {
    throw new Error('usage: phase4-control.ts <campaignId> pause|resume|cancel')
  }
  const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' }, select: { id: true } })
  const req = new Request('http://localhost/qa')

  if (action === 'pause') await pauseCampaign(admin.id, id, req)
  else if (action === 'resume') await resumeCampaign(admin.id, id, req)
  else console.log(await cancelCampaign(admin.id, id, req))

  const c = await prisma.campaign.findUniqueOrThrow({ where: { id }, select: { status: true, pausedAt: true } })
  console.log(`${action}: campaign is now ${c.status}${c.pausedAt ? ` (paused at ${c.pausedAt.toISOString()})` : ''}`)
}

main()
  .catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())

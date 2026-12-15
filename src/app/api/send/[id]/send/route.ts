// POST /api/send/[id]/send — the wizard's single "Send" button.
//
// Sets the schedule (or clears it, meaning "now") and hands the draft to the same
// launchCampaign() the advanced screen uses. `confirmCount` is the number the
// review page showed: the person no longer has to TYPE it, but the server still
// re-resolves the audience and refuses if it no longer matches — so an unsubscribe
// that landed while the page was open cannot be sent to anyway.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requirePermission } from '@/lib/rbac'
import { prisma } from '@/lib/prisma'
import { handleUserError, parseBody } from '@/lib/api'
import { launchCampaign } from '@/lib/campaigns/service'
import { UserError } from '@/lib/users'

const bodySchema = z.object({
  confirmCount: z.coerce.number().int().min(0),
  /** null / absent = send as soon as it is confirmed. */
  scheduledAt: z.preprocess((v) => (v === '' ? null : v), z.coerce.date().nullable()).optional().default(null),
})

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.send')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, bodySchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    const campaign = await prisma.campaign.findUnique({ where: { id }, select: { status: true } })
    if (!campaign) throw new UserError(404, 'That message no longer exists.')
    if (campaign.status !== 'DRAFT') throw new UserError(409, 'That message has already been sent or scheduled.')

    await prisma.campaign.update({ where: { id }, data: { scheduledAt: body.data.scheduledAt } })
    return NextResponse.json(await launchCampaign(guard.user.id, id, body.data.confirmCount, req))
  } catch (err) {
    return handleUserError(err)
  }
}

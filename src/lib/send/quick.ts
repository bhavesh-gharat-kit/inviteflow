// lib/send/quick.ts — turn the wizard's three plain answers into the real
// template + campaign the rest of the system understands.
//
// The wizard never invents a second send path. It writes an ordinary Template and
// an ordinary Campaign (DRAFT) through the same services the advanced screens use,
// and the review step launches through the same launchCampaign() — so every
// guarantee on the advanced path (the audience re-check, one row per recipient,
// suppression, throttling) holds here unchanged.
//
// What the wizard deliberately does NOT set is every technical option: no
// per-campaign delay, no batch size, no From/Reply-To override, no event. Those
// fall back to the global settings an admin chose once.

import { randomBytes } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { UserError } from '@/lib/users'
import { createTemplate, updateTemplate } from '@/lib/templates/service'
import { createCampaign, updateCampaign } from '@/lib/campaigns/service'
import { templateInputSchema } from '@/lib/validation/templates'
import { campaignInputSchema } from '@/lib/validation/campaigns'
import type { QuickDraftInput } from '@/lib/validation/send'
import { contentProblems, renderDesign } from '@/lib/send/designs'

export interface QuickDraftResult {
  campaignId: string
  templateId: string
}

/** A short random suffix: template names are unique, and two people may both write "News". */
function uniqueName(subject: string): string {
  return `${subject.slice(0, 120)} (${randomBytes(3).toString('hex')})`
}

export async function saveQuickDraft(actorId: string, input: QuickDraftInput, req: Request): Promise<QuickDraftResult> {
  const problems = contentProblems(input.subject, input.designId, input.content)
  if (problems.length > 0) throw new UserError(400, problems[0])

  const { html, text } = renderDesign(input.designId, input.content)
  const sendMode = input.scheduledAt ? ('schedule' as const) : ('now' as const)

  // ---- editing a draft the person already started --------------------------
  if (input.campaignId) {
    const existing = await prisma.campaign.findUnique({
      where: { id: input.campaignId },
      select: { id: true, name: true, status: true, templateId: true, template: { select: { name: true, version: true } } },
    })
    if (!existing) throw new UserError(404, 'That draft no longer exists — start the message again.')
    if (existing.status !== 'DRAFT') {
      throw new UserError(409, 'That message has already been sent or scheduled, so it cannot be changed. Start a new one.')
    }

    const template = templateInputSchema.parse({ name: existing.template.name, subject: input.subject, htmlBody: html, textBody: text })
    await updateTemplate(actorId, existing.templateId, { ...template, version: existing.template.version }, req)

    await updateCampaign(
      actorId,
      existing.id,
      campaignInputSchema.parse({
        name: existing.name,
        templateId: existing.templateId,
        listIds: input.listIds,
        sendMode,
        scheduledAt: input.scheduledAt,
      }),
      req
    )
    return { campaignId: existing.id, templateId: existing.templateId }
  }

  // ---- a new message ---------------------------------------------------------
  const template = await createTemplate(
    actorId,
    templateInputSchema.parse({ name: uniqueName(input.subject), subject: input.subject, htmlBody: html, textBody: text }),
    req
  )
  const campaign = await createCampaign(
    actorId,
    campaignInputSchema.parse({
      name: input.subject.slice(0, 200),
      templateId: template.id,
      listIds: input.listIds,
      sendMode,
      scheduledAt: input.scheduledAt,
    }),
    req
  )
  return { campaignId: campaign.id, templateId: template.id }
}

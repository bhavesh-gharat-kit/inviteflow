// lib/templates/service.ts — template CRUD behind /api/templates/** and the pages.

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import { discoverTemplateVariables, renderTemplate, type RenderContact } from '@/lib/templates/render'
import { TEMPLATE_PAGE_SIZE, type TemplateInput, type TemplateUpdateInput } from '@/lib/validation/templates'

const DEVANAGARI = /[ऀ-ॿ]/

/** What gets stored alongside the text: discovered tags and the bilingual flag. */
function derived(t: TemplateInput) {
  return {
    variables: discoverTemplateVariables([t.subject, t.htmlBody, t.textBody]),
    isBilingual: DEVANAGARI.test(t.subject + t.htmlBody + t.textBody),
  }
}

export async function listTemplates(query: { q?: string; page: number }) {
  const where: Prisma.TemplateWhereInput = query.q ? { OR: [{ name: { contains: query.q } }, { subject: { contains: query.q } }] } : {}
  const [total, templates] = await Promise.all([
    prisma.template.count({ where }),
    prisma.template.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * TEMPLATE_PAGE_SIZE,
      take: TEMPLATE_PAGE_SIZE,
      select: {
        id: true, name: true, subject: true, variables: true, isBilingual: true, version: true, updatedAt: true,
        updatedBy: { select: { name: true } },
      },
    }),
  ])
  return { templates, total, page: query.page, pageCount: Math.max(1, Math.ceil(total / TEMPLATE_PAGE_SIZE)) }
}

export const getTemplate = (id: string) => prisma.template.findUnique({ where: { id } })

/**
 * How many campaigns reference this template. Deleting a template a campaign
 * points at would destroy the record of what was actually sent, so delete
 * refuses (409) while this is non-zero.
 */
export async function templateUsageCount(id: string): Promise<number> {
  const [campaigns, steps] = await Promise.all([prisma.campaign.count({ where: { templateId: id } }), prisma.sequenceStep.count({ where: { templateId: id } })])
  return campaigns + steps
}

function nameTaken(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

export async function createTemplate(actorId: string, input: TemplateInput, req: Request) {
  try {
    return await prisma.$transaction(async (tx) => {
      const t = await tx.template.create({ data: { ...input, ...derived(input), updatedById: actorId } })
      await writeAudit({ action: 'template.create', userId: actorId, entity: 'Template', entityId: t.id, meta: { name: t.name }, req }, tx)
      return t
    })
  } catch (err) {
    if (nameTaken(err)) throw new UserError(409, 'A template with that name already exists.')
    throw err
  }
}

export async function updateTemplate(actorId: string, id: string, input: TemplateUpdateInput, req: Request) {
  const { version, ...fields } = input
  try {
    return await prisma.$transaction(async (tx) => {
      // Compare-and-set on the version: if someone saved since this editor
      // loaded, nothing matches and nothing is overwritten.
      const res = await tx.template.updateMany({
        where: { id, version },
        data: { ...fields, ...derived(fields), updatedById: actorId, version: { increment: 1 } },
      })
      if (res.count === 0) {
        const exists = await tx.template.findUnique({ where: { id }, select: { id: true } })
        throw exists
          ? new UserError(409, 'This template was changed by someone else since you opened it. Reload to see their version — your edits here have not been saved.')
          : new UserError(404, 'Template not found')
      }
      await writeAudit({ action: 'template.update', userId: actorId, entity: 'Template', entityId: id, meta: { name: fields.name, version: version + 1 }, req }, tx)
      return tx.template.findUniqueOrThrow({ where: { id } })
    })
  } catch (err) {
    if (nameTaken(err)) throw new UserError(409, 'A template with that name already exists.')
    throw err
  }
}

export async function duplicateTemplate(actorId: string, id: string, req: Request) {
  const src = await getTemplate(id)
  if (!src) throw new UserError(404, 'Template not found')
  for (let n = 1; n <= 20; n++) {
    const name = `${src.name.slice(0, 130)} (copy${n > 1 ? ` ${n}` : ''})`
    try {
      return await createTemplate(actorId, { name, subject: src.subject, htmlBody: src.htmlBody, textBody: src.textBody }, req)
    } catch (err) {
      if (!(err instanceof UserError && err.status === 409)) throw err
    }
  }
  throw new UserError(409, 'Could not find a free name for the copy — rename an existing copy first.')
}

export async function deleteTemplate(actorId: string, id: string, req: Request) {
  const used = await templateUsageCount(id)
  if (used > 0) throw new UserError(409, `This template is used by ${used} campaign${used === 1 ? '' : 's'} and cannot be deleted. Duplicate it instead, or remove it from those campaigns first.`)
  try {
    await prisma.$transaction(async (tx) => {
      const t = await tx.template.delete({ where: { id }, select: { name: true } })
      await writeAudit({ action: 'template.delete', userId: actorId, entity: 'Template', entityId: id, meta: { name: t.name }, req }, tx)
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') throw new UserError(404, 'Template not found')
    throw err
  }
}

// ---------------------------------------------------------------------------
// Preview / test send
// ---------------------------------------------------------------------------

/** Rendered against when no real contact is picked in the editor. */
export const SAMPLE_CONTACT: RenderContact = {
  email: 'info@example-academy.in',
  name: 'Ananya Sharma',
  organisation: 'Example Academy',
  phone: '98765 43210',
  city: 'Pune',
  state: 'Maharashtra',
  type: 'Coaching Center',
  website: 'https://example-academy.in',
  customFields: null,
}

export async function contactForRender(contactId: string | null | undefined): Promise<RenderContact> {
  if (!contactId) return SAMPLE_CONTACT
  const c = await prisma.contact.findUnique({ where: { id: contactId } })
  if (!c) throw new UserError(404, 'That contact no longer exists.')
  return { ...c, customFields: (c.customFields ?? null) as Record<string, unknown> | null }
}

export async function previewTemplate(input: { subject: string; htmlBody: string; textBody: string; contactId?: string | null }) {
  const contact = await contactForRender(input.contactId)
  return renderTemplate(input, { contact, mode: 'preview' })
}

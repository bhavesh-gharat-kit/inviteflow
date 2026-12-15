// lib/whatsapp/templates.ts — templates, and the fact that Meta owns them.
//
// This is the one place where WhatsApp differs from email in a way that cannot
// be abstracted away. An email template is ours: edit the copy, save, and the
// next send uses it. A WhatsApp marketing template is Meta's: it is submitted,
// reviewed by a human or a classifier, approved or rejected, and may later be
// PAUSED or DISABLED because recipients blocked the number. Nothing here can
// make a template sendable — only a sync can discover that Meta did.
//
// So this module holds two different kinds of operation, and the distinction
// matters when reading it:
//
//   syncTemplates()      Meta → here. Authoritative for status and copy.
//   submitTemplate()     here → Meta. Creates a PENDING review.
//   create/update/delete Local only. Editing the paramMap, or drafting copy
//                        before it is submitted.
//
// What is genuinely OURS is the paramMap: the ordered merge expressions that
// fill {{1}}, {{2}}. Meta neither knows nor cares what they mean, and a sync
// must therefore never overwrite one — the `paramMap` of an existing row is
// preserved on every sync, and only RESIZED when the body's placeholder count
// changed at Meta.

import { Prisma, WaHeaderFormat, WaTemplateCategory, WaTemplateStatus } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import {
  createTemplate,
  deleteTemplate,
  describeWaError,
  getWaConfig,
  listTemplates,
  type MetaTemplateComponent,
} from '@/lib/whatsapp/client'
import { checkParamMap, countPlaceholders, type ParamMapProblem } from '@/lib/whatsapp/render'
import { WA_TEMPLATE_PAGE_SIZE, type WaTemplateInput, type WaTemplateListQuery } from '@/lib/validation/whatsapp'

// ---------------------------------------------------------------------------
// Meta's vocabulary → ours
// ---------------------------------------------------------------------------

/**
 * Meta publishes more statuses than are worth modelling, and adds to the list
 * between API versions. They collapse into the five that change what a human
 * can do, and anything unrecognised becomes DISABLED — the safe reading, since
 * the only status that may be launched is APPROVED.
 */
function mapStatus(metaStatus: string): WaTemplateStatus {
  switch (metaStatus.toUpperCase()) {
    case 'APPROVED':
      return WaTemplateStatus.APPROVED
    case 'PENDING':
    case 'IN_APPEAL':
    case 'PENDING_DELETION':
      return WaTemplateStatus.PENDING
    case 'REJECTED':
      return WaTemplateStatus.REJECTED
    case 'PAUSED':
    case 'LIMIT_EXCEEDED':
      return WaTemplateStatus.PAUSED
    default:
      return WaTemplateStatus.DISABLED
  }
}

function mapCategory(metaCategory: string): WaTemplateCategory {
  switch (metaCategory.toUpperCase()) {
    case 'UTILITY':
      return WaTemplateCategory.UTILITY
    case 'AUTHENTICATION':
      return WaTemplateCategory.AUTHENTICATION
    default:
      return WaTemplateCategory.MARKETING
  }
}

function mapHeaderFormat(format: string | undefined): WaHeaderFormat {
  switch ((format ?? '').toUpperCase()) {
    case 'TEXT':
      return WaHeaderFormat.TEXT
    case 'IMAGE':
      return WaHeaderFormat.IMAGE
    case 'DOCUMENT':
      return WaHeaderFormat.DOCUMENT
    case 'VIDEO':
      return WaHeaderFormat.VIDEO
    default:
      return WaHeaderFormat.NONE
  }
}

interface FlatTemplate {
  headerFormat: WaHeaderFormat
  headerText: string | null
  bodyText: string
  footerText: string | null
  buttons: MetaTemplateComponent['buttons'] | null
}

/** Meta's `components` array → the flat columns this app stores. */
function flatten(components: MetaTemplateComponent[] | undefined): FlatTemplate {
  const out: FlatTemplate = { headerFormat: WaHeaderFormat.NONE, headerText: null, bodyText: '', footerText: null, buttons: null }

  for (const c of components ?? []) {
    switch (c.type?.toUpperCase()) {
      case 'HEADER':
        out.headerFormat = mapHeaderFormat(c.format)
        out.headerText = out.headerFormat === WaHeaderFormat.TEXT ? (c.text ?? null) : null
        break
      case 'BODY':
        out.bodyText = c.text ?? ''
        break
      case 'FOOTER':
        out.footerText = c.text ?? null
        break
      case 'BUTTONS':
        out.buttons = c.buttons ?? null
        break
    }
  }

  return out
}

/** The flat columns → the `components` array Meta takes on submission. */
function toComponents(t: {
  headerFormat: WaHeaderFormat
  headerText: string | null
  bodyText: string
  footerText: string | null
  buttons: unknown
}): MetaTemplateComponent[] {
  const components: MetaTemplateComponent[] = []

  if (t.headerFormat === WaHeaderFormat.TEXT && t.headerText) {
    components.push({ type: 'HEADER', format: 'TEXT', text: t.headerText })
  } else if (t.headerFormat !== WaHeaderFormat.NONE) {
    components.push({ type: 'HEADER', format: t.headerFormat })
  }

  components.push({ type: 'BODY', text: t.bodyText })
  if (t.footerText) components.push({ type: 'FOOTER', text: t.footerText })

  const buttons = Array.isArray(t.buttons) ? (t.buttons as MetaTemplateComponent['buttons']) : null
  if (buttons && buttons.length > 0) components.push({ type: 'BUTTONS', buttons })

  return components
}

/**
 * Meta requires an `example` for every placeholder on submission — it is what
 * the reviewer reads. Generated from the paramMap's fallbacks where they exist,
 * because a fallback is already a human-written example of that field, and
 * "Sample" where they do not.
 */
function examplesFor(paramMap: string[]): string[] {
  return paramMap.map((expression) => {
    const bar = expression.indexOf('|')
    const fallback = bar === -1 ? '' : expression.slice(bar + 1).trim()
    if (fallback !== '') return fallback
    const path = (bar === -1 ? expression : expression.slice(0, bar)).trim()
    return path.split('.').pop() || 'Sample'
  })
}

// ---------------------------------------------------------------------------
// Sync: Meta → here
// ---------------------------------------------------------------------------

export interface SyncReport {
  fetched: number
  created: number
  updated: number
  /** Rows that had a metaId which Meta no longer returns — marked DISABLED. */
  vanished: number
  /** Templates whose placeholder count changed, so their paramMap was resized. */
  remapped: string[]
}

/**
 * Pull every template on the WABA and reconcile it with the local rows.
 *
 * Upserted on (name, language), which is the identity Meta itself uses. A
 * template that exists here but not there is NOT deleted: it may be a local
 * draft that was never submitted (status LOCAL, no metaId), and deleting
 * someone's unsubmitted copy because a network call came back short would be
 * indefensible. One that DID have a metaId and has gone is marked DISABLED,
 * which stops it being launched while leaving its history readable.
 */
export async function syncTemplates(actorId: string | null, req?: Request): Promise<SyncReport> {
  const config = await getWaConfig()
  const metaTemplates = await listTemplates(config)

  const report: SyncReport = { fetched: metaTemplates.length, created: 0, updated: 0, vanished: 0, remapped: [] }
  const seenMetaIds = new Set<string>()

  for (const meta of metaTemplates) {
    seenMetaIds.add(meta.id)
    const flat = flatten(meta.components)
    const needed = countPlaceholders(flat.bodyText)
    const headerNeeded = flat.headerFormat === WaHeaderFormat.TEXT ? countPlaceholders(flat.headerText ?? '') : 0

    const existing = await prisma.waTemplate.findUnique({
      where: { name_language: { name: meta.name, language: meta.language } },
      select: { id: true, paramMap: true, headerParamMap: true, bodyText: true },
    })

    // Ours, never Meta's: keep the mapping and only resize it.
    const paramMap = resize(asStringArray(existing?.paramMap), needed)
    const headerParamMap = resize(asStringArray(existing?.headerParamMap), headerNeeded)
    if (existing && asStringArray(existing.paramMap).length !== needed) {
      report.remapped.push(`${meta.name} (${meta.language})`)
    }

    const data = {
      category: mapCategory(meta.category),
      status: mapStatus(meta.status),
      metaId: meta.id,
      headerFormat: flat.headerFormat,
      headerText: flat.headerText,
      bodyText: flat.bodyText,
      footerText: flat.footerText,
      buttons: (flat.buttons ?? Prisma.DbNull) as Prisma.InputJsonValue | typeof Prisma.DbNull,
      components: (meta.components ?? Prisma.DbNull) as Prisma.InputJsonValue | typeof Prisma.DbNull,
      paramMap: paramMap as Prisma.InputJsonValue,
      headerParamMap: headerParamMap as Prisma.InputJsonValue,
      rejectedReason: meta.rejected_reason ?? null,
      qualityScore: meta.quality_score?.score ?? null,
      syncedAt: new Date(),
    }

    if (existing) {
      await prisma.waTemplate.update({ where: { id: existing.id }, data })
      report.updated++
    } else {
      await prisma.waTemplate.create({ data: { name: meta.name, language: meta.language, ...data } })
      report.created++
    }
  }

  // Everything that Meta knew about once and does not now.
  const orphans = await prisma.waTemplate.findMany({
    where: { metaId: { not: null }, status: { not: WaTemplateStatus.DISABLED } },
    select: { id: true, metaId: true, name: true },
  })
  for (const orphan of orphans) {
    if (orphan.metaId && !seenMetaIds.has(orphan.metaId)) {
      await prisma.waTemplate.update({
        where: { id: orphan.id },
        data: { status: WaTemplateStatus.DISABLED, syncedAt: new Date() },
      })
      report.vanished++
    }
  }

  await writeAudit({
    action: 'whatsapp.templates.sync',
    userId: actorId,
    entity: 'WaTemplate',
    meta: { ...report, remapped: report.remapped.length },
    req,
  })
  console.info(
    `[whatsapp] template sync: fetched ${report.fetched}, created ${report.created}, updated ${report.updated}, disabled ${report.vanished}`
  )
  return report
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((v) => (typeof v === 'string' ? v : ''))
}

/**
 * Grow or shrink a paramMap to `size`, keeping whatever was already mapped.
 *
 * A new slot is '' rather than a guess, which checkParamMap() then reports as
 * unmapped — the template simply cannot be launched until a human says what
 * the new placeholder means.
 */
function resize(current: string[], size: number): string[] {
  if (current.length === size) return current
  const out = current.slice(0, size)
  while (out.length < size) out.push('')
  return out
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

export async function listWaTemplates(query: WaTemplateListQuery) {
  const where: Prisma.WaTemplateWhereInput = {}
  if (query.q) where.OR = [{ name: { contains: query.q } }, { bodyText: { contains: query.q } }]
  if (query.status) where.status = query.status as WaTemplateStatus

  const [total, templates] = await Promise.all([
    prisma.waTemplate.count({ where }),
    prisma.waTemplate.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * WA_TEMPLATE_PAGE_SIZE,
      take: WA_TEMPLATE_PAGE_SIZE,
      select: {
        id: true,
        name: true,
        language: true,
        category: true,
        status: true,
        headerFormat: true,
        bodyText: true,
        qualityScore: true,
        rejectedReason: true,
        paramMap: true,
        syncedAt: true,
        updatedAt: true,
        _count: { select: { campaigns: true } },
      },
    }),
  ])

  return {
    templates,
    total,
    page: query.page,
    pageCount: Math.max(1, Math.ceil(total / WA_TEMPLATE_PAGE_SIZE)),
  }
}

export async function getWaTemplate(id: string) {
  return prisma.waTemplate.findUnique({
    where: { id },
    include: { updatedBy: { select: { name: true } }, _count: { select: { campaigns: true } } },
  })
}

export type WaTemplateDetail = NonNullable<Awaited<ReturnType<typeof getWaTemplate>>>

export async function getWaTemplateOrThrow(id: string): Promise<WaTemplateDetail> {
  const template = await getWaTemplate(id)
  if (!template) throw new UserError(404, 'Template not found')
  return template
}

/** Approved templates only — what a campaign may actually be built on. */
export async function sendableTemplates() {
  return prisma.waTemplate.findMany({
    where: { status: WaTemplateStatus.APPROVED },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      language: true,
      category: true,
      headerFormat: true,
      headerText: true,
      bodyText: true,
      footerText: true,
      buttons: true,
      paramMap: true,
      headerParamMap: true,
    },
  })
}

/**
 * Every static problem with a template, as the editor and the launch preview
 * both show it. Separate from checkParamMap so callers get one list covering
 * the body AND the header.
 */
export function templateProblems(t: {
  bodyText: string
  headerFormat: WaHeaderFormat | string
  headerText: string | null
  paramMap: unknown
  headerParamMap: unknown
}): ParamMapProblem[] {
  const problems = checkParamMap(t.bodyText, asStringArray(t.paramMap), 'body')
  if (t.headerFormat === WaHeaderFormat.TEXT) {
    problems.push(...checkParamMap(t.headerText ?? '', asStringArray(t.headerParamMap), 'header'))
  }
  return problems
}

// ---------------------------------------------------------------------------
// Local write
// ---------------------------------------------------------------------------

/** Statuses whose copy may still be edited here. Once Meta has it, Meta owns it. */
const LOCALLY_EDITABLE: WaTemplateStatus[] = [WaTemplateStatus.LOCAL, WaTemplateStatus.REJECTED]

export async function createWaTemplate(actorId: string, input: WaTemplateInput, req: Request) {
  const clash = await prisma.waTemplate.findUnique({
    where: { name_language: { name: input.name, language: input.language } },
    select: { id: true },
  })
  if (clash) throw new UserError(409, `A template named "${input.name}" already exists in ${input.language}.`)

  const template = await prisma.waTemplate.create({
    data: {
      name: input.name,
      language: input.language,
      category: input.category as WaTemplateCategory,
      status: WaTemplateStatus.LOCAL,
      headerFormat: input.headerFormat as WaHeaderFormat,
      headerText: input.headerText,
      bodyText: input.bodyText,
      footerText: input.footerText,
      paramMap: input.paramMap as Prisma.InputJsonValue,
      headerParamMap: input.headerParamMap as Prisma.InputJsonValue,
      updatedById: actorId,
    },
  })

  await writeAudit({
    action: 'whatsapp.template.create',
    userId: actorId,
    entity: 'WaTemplate',
    entityId: template.id,
    meta: { name: template.name, language: template.language },
    req,
  })
  return template
}

export async function updateWaTemplate(actorId: string, id: string, input: WaTemplateInput, req: Request) {
  const existing = await prisma.waTemplate.findUnique({ where: { id }, select: { status: true, name: true, language: true } })
  if (!existing) throw new UserError(404, 'Template not found')

  // The paramMap is ours and may always be corrected — that is how a synced
  // template becomes usable at all. The COPY may only change while Meta has
  // not accepted it, because changing it here would make this row disagree
  // with what recipients actually receive.
  const copyEditable = LOCALLY_EDITABLE.includes(existing.status)
  if (!copyEditable && (input.name !== existing.name || input.language !== existing.language)) {
    throw new UserError(
      409,
      `This template is ${existing.status.toLowerCase()} at Meta, so its name and language cannot change here. Create a new template instead.`
    )
  }

  const template = await prisma.waTemplate.update({
    where: { id },
    data: {
      ...(copyEditable
        ? {
            name: input.name,
            language: input.language,
            category: input.category as WaTemplateCategory,
            headerFormat: input.headerFormat as WaHeaderFormat,
            headerText: input.headerText,
            bodyText: input.bodyText,
            footerText: input.footerText,
          }
        : {}),
      paramMap: input.paramMap as Prisma.InputJsonValue,
      headerParamMap: input.headerParamMap as Prisma.InputJsonValue,
      updatedById: actorId,
    },
  })

  await writeAudit({
    action: 'whatsapp.template.update',
    userId: actorId,
    entity: 'WaTemplate',
    entityId: id,
    meta: { name: template.name, copyEditable },
    req,
  })
  return template
}

export async function deleteWaTemplate(actorId: string, id: string, req: Request): Promise<void> {
  const existing = await prisma.waTemplate.findUnique({
    where: { id },
    select: { name: true, language: true, metaId: true, _count: { select: { campaigns: true } } },
  })
  if (!existing) throw new UserError(404, 'Template not found')
  if (existing._count.campaigns > 0) {
    throw new UserError(
      409,
      `${existing._count.campaigns} campaign${existing._count.campaigns === 1 ? '' : 's'} use this template. Delete those first — their send history depends on it.`
    )
  }

  // Deleted at Meta too when it exists there, otherwise the next sync simply
  // recreates this row and the delete looks like it did nothing. A failure
  // there does not block the local delete: the row is ours to remove, and the
  // reason is logged.
  if (existing.metaId) {
    try {
      const config = await getWaConfig()
      await deleteTemplate(config, existing.name)
    } catch (err) {
      console.error(`[whatsapp] could not delete template "${existing.name}" at Meta: ${describeWaError(err)}`)
    }
  }

  await prisma.waTemplate.delete({ where: { id } })
  await writeAudit({
    action: 'whatsapp.template.delete',
    userId: actorId,
    entity: 'WaTemplate',
    entityId: id,
    meta: { name: existing.name, language: existing.language, hadMetaId: Boolean(existing.metaId) },
    req,
  })
}

// ---------------------------------------------------------------------------
// Submit: here → Meta
// ---------------------------------------------------------------------------

export interface SubmitResult {
  metaId: string
  status: WaTemplateStatus
}

/**
 * Send a template to Meta for approval.
 *
 * Refused while the paramMap does not match the body: a template whose
 * placeholder count disagrees with its mapping is rejected by Meta anyway, and
 * a rejection costs a review cycle and counts against the account. Better to
 * fail here with a sentence that says what to fix.
 */
export async function submitWaTemplate(actorId: string, id: string, req: Request): Promise<SubmitResult> {
  const template = await getWaTemplateOrThrow(id)

  if (template.status === WaTemplateStatus.PENDING) {
    throw new UserError(409, 'This template is already in review at Meta.')
  }
  if (template.status === WaTemplateStatus.APPROVED) {
    throw new UserError(409, 'This template is already approved. Create a new one to change the copy.')
  }

  const problems = templateProblems(template)
  if (problems.length > 0) {
    throw new UserError(400, `This template cannot be submitted yet: ${problems[0].message}`)
  }

  const config = await getWaConfig()
  const components = toComponents(template)

  // Meta reads the examples; a submission without them is rejected as
  // incomplete rather than reviewed.
  const bodyExamples = examplesFor(asStringArray(template.paramMap))
  if (bodyExamples.length > 0) {
    const body = components.find((c) => c.type === 'BODY')
    if (body) body.example = { body_text: [bodyExamples] }
  }
  const headerExamples = examplesFor(asStringArray(template.headerParamMap))
  if (headerExamples.length > 0) {
    const header = components.find((c) => c.type === 'HEADER')
    if (header) header.example = { header_text: headerExamples }
  }

  const created = await createTemplate(config, {
    name: template.name,
    language: template.language,
    category: template.category,
    components,
  })

  const status = mapStatus(created.status ?? 'PENDING')
  await prisma.waTemplate.update({
    where: { id },
    data: {
      metaId: created.id,
      status,
      // Meta may recategorise a template on submission (a "utility" that reads
      // as marketing), and its answer is the truth about what it will cost.
      category: mapCategory(created.category ?? template.category),
      rejectedReason: null,
      syncedAt: new Date(),
    },
  })

  await writeAudit({
    action: 'whatsapp.template.submit',
    userId: actorId,
    entity: 'WaTemplate',
    entityId: id,
    meta: { name: template.name, language: template.language, metaId: created.id, status },
    req,
  })
  console.info(`[whatsapp] template "${template.name}" (${template.language}) submitted — Meta id ${created.id}, status ${status}`)

  return { metaId: created.id, status }
}

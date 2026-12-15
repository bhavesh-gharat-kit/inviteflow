// lib/contacts/import.ts — the import engine.
//
// ONE pass serves both the dry-run preview and the real commit. The only
// difference is whether the writes at the end of each chunk happen, so the
// numbers on the preview screen are produced by exactly the code that decides
// what gets written — they cannot drift apart.
//
// Memory and speed: rows stream out of the file and are processed in chunks of
// CHUNK_SIZE. Per chunk that is three indexed IN() lookups (existing contacts,
// existing email-less contacts, suppressions) and, on commit, two createMany
// calls — never a query per row. The only state that grows with the file is the
// set of keys seen so far, to catch duplicates inside the file.
//
// Every row lands in exactly ONE bucket, checked in this order:
//   invalid  ->  suppressed  ->  duplicate in file  ->  already exists  ->  new
// so the five counts always sum to the number of data rows.

import { randomUUID } from 'node:crypto'
import { Prisma, ImportStatus } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import { normaliseEmail } from '@/lib/utils'
import { hasIdentity, identityKeyFor } from '@/lib/contacts/identity'
import { normaliseHeaders, openStoredFile, readRows, type ImportFormat } from '@/lib/contacts/file-reader'
import { rememberMapping } from '@/lib/contacts/mapping'
import { contactPhoneE164, defaultCountryCode } from '@/lib/whatsapp/contact-phone'
import { deleteFile } from '@/utils/upload'
import {
  CONTACT_FIELD_KEYS,
  FIELD_LIMITS,
  type ContactFieldKey,
} from '@/lib/validation/contacts'
import {
  emptyReport,
  type ImportMapping,
  type ImportReport,
  type RowKind,
  type SampleRow,
} from '@/lib/validation/import'

export const CHUNK_SIZE = 2000
const SAMPLE_SIZE = 20
const PROBLEM_SIZE = 10
const MAX_CUSTOM_VALUE = 2000

const emailCheck = z.email()

type StoredFields = Partial<Record<ContactFieldKey, string | null>>

interface Candidate {
  rowNumber: number
  email: string | null
  fields: StoredFields
  customFields: Record<string, string> | null
  identityKey: string | null
  invalidReason?: string
  invalidValue?: string
}

interface BatchFile {
  id: string
  format: string
  storageUrl: string
  storagePath: string
}

const clean = (v: string | undefined, max: number): string | null => {
  const t = (v ?? '').replace(/\s+/g, ' ').trim()
  return t === '' ? null : t.slice(0, max)
}

// ---------------------------------------------------------------------------
// Mapping validation
// ---------------------------------------------------------------------------

/** Throws a UserError describing what is wrong with a mapping, if anything. */
export function validateMapping(mapping: ImportMapping, headers: string[]): void {
  const used = new Map<string, string>()
  for (const h of headers) {
    const t = mapping[h]
    if (!t) throw new UserError(400, `Column "${h}" has no mapping — choose a field, custom field, or ignore.`)
    if (t === 'custom' || t === 'skip') continue
    const prev = used.get(t)
    if (prev) throw new UserError(400, `"${prev}" and "${h}" are both mapped to ${t}. Map each field once.`)
    used.set(t, h)
  }
  const m = new Set(used.keys())
  if (!m.has('email') && !m.has('name') && !m.has('organisation') && !m.has('phone') && !m.has('website')) {
    throw new UserError(400, 'Map at least an Email column, or a Name / Organisation / Phone / Website column to identify each row.')
  }
}

// ---------------------------------------------------------------------------
// Row -> candidate
// ---------------------------------------------------------------------------

function toCandidate(rowNumber: number, row: string[], headers: string[], mapping: ImportMapping): Candidate {
  const fields: StoredFields = {}
  let custom: Record<string, string> | null = null
  let emailRaw = ''

  headers.forEach((h, i) => {
    const target = mapping[h]
    const raw = row[i]
    if (target === 'skip' || raw === undefined) return
    if (target === 'custom') {
      const v = clean(raw, MAX_CUSTOM_VALUE)
      if (v) (custom ??= {})[h] = v
    } else if (target === 'email') {
      emailRaw = (raw ?? '').trim()
    } else if (target) {
      fields[target] = clean(raw, FIELD_LIMITS[target])
    }
  })

  const c: Candidate = { rowNumber, email: null, fields, customFields: custom, identityKey: null }

  if (emailRaw !== '') {
    const email = normaliseEmail(emailRaw)
    if (email.length > FIELD_LIMITS.email || !emailCheck.safeParse(email).success) {
      c.invalidReason = 'Not a valid email address'
      c.invalidValue = emailRaw.slice(0, 80)
      return c
    }
    c.email = email
    return c
  }

  // No email. Kept as a contact (it is still a prospect), keyed on its details.
  const identity = { ...fields, customFields: custom }
  if (!hasIdentity(identity)) {
    c.invalidReason = 'No email and no name, organisation, phone or website'
    c.invalidValue = ''
    return c
  }
  c.identityKey = identityKeyFor(identity)
  return c
}

function storedView(c: Candidate): SampleRow['stored'] {
  const stored: SampleRow['stored'] = { customFields: c.customFields }
  for (const k of CONTACT_FIELD_KEYS) {
    if (k === 'email') stored.email = c.email
    else stored[k] = c.fields[k] ?? null
  }
  return stored
}

function merge(into: ImportReport, from: ImportReport) {
  into.totalRows += from.totalRows
  into.newWithoutEmail += from.newWithoutEmail
  into.listMembersAdded += from.listMembersAdded
  for (const k of Object.keys(from.counts) as RowKind[]) into.counts[k] += from.counts[k]
}

// ---------------------------------------------------------------------------
// The pass
// ---------------------------------------------------------------------------

interface RunOptions {
  batch: BatchFile
  mapping: ImportMapping
  dryRun: boolean
  /** Commit only: list that every imported (new or already-existing) contact joins. */
  listId?: string | null
  /** Mutated as the run proceeds, so a failure can still report how far it got. */
  report: ImportReport
}

export async function runImport({ batch, mapping, dryRun, listId, report }: RunOptions): Promise<ImportReport> {
  const started = Date.now()
  const format = batch.format as ImportFormat
  // Resolved once for the whole run, not per row: a 21,000-row file would
  // otherwise make 21,000 settings lookups to learn the same two digits.
  const countryCode = await defaultCountryCode()
  const seen = new Set<string>() // emails, and "k:"+identityKey for email-less rows
  let headers: string[] | null = null
  let rowNumber = 0
  let chunk: string[][] = []

  const flush = async () => {
    if (chunk.length === 0) return
    const candidates = chunk.map((row) => toCandidate(++rowNumber, row, headers!, mapping))
    chunk = []
    await processChunk(candidates)
  }

  async function processChunk(candidates: Candidate[]) {
    const emails = [...new Set(candidates.flatMap((c) => (c.email ? [c.email] : [])))]
    const keys = [...new Set(candidates.flatMap((c) => (c.identityKey ? [c.identityKey] : [])))]

    const [existingByEmail, existingByKey, suppressed] = await Promise.all([
      emails.length ? prisma.contact.findMany({ where: { email: { in: emails } }, select: { id: true, email: true } }) : [],
      keys.length ? prisma.contact.findMany({ where: { identityKey: { in: keys } }, select: { id: true, identityKey: true } }) : [],
      emails.length ? prisma.suppression.findMany({ where: { email: { in: emails } }, select: { email: true } }) : [],
    ])
    const idByEmail = new Map(existingByEmail.map((c) => [c.email!, c.id]))
    const idByKey = new Map(existingByKey.map((c) => [c.identityKey!, c.id]))
    const suppressedSet = new Set(suppressed.map((s) => s.email))

    // This chunk's tallies. Merged into `report` only once its writes have
    // committed, so a failed chunk is never counted as imported.
    const delta = emptyReport()
    const toCreate: Candidate[] = []
    const createIds: string[] = []
    const existingIds: string[] = []

    for (const c of candidates) {
      let kind: RowKind
      const dedupeKey = c.email ?? (c.identityKey ? `k:${c.identityKey}` : null)

      if (c.invalidReason) {
        kind = 'invalid'
        if (report.problems.length < PROBLEM_SIZE) {
          report.problems.push({ rowNumber: c.rowNumber, reason: c.invalidReason, value: c.invalidValue ?? '' })
        }
      } else if (c.email && suppressedSet.has(c.email)) {
        kind = 'suppressed'
      } else if (dedupeKey && seen.has(dedupeKey)) {
        kind = 'duplicate_in_file'
      } else {
        const existingId = c.email ? idByEmail.get(c.email) : idByKey.get(c.identityKey!)
        if (existingId) {
          kind = 'existing'
          existingIds.push(existingId)
        } else {
          kind = 'new'
          toCreate.push(c)
          createIds.push(randomUUID())
        }
      }
      if (dedupeKey && kind !== 'invalid' && kind !== 'suppressed') seen.add(dedupeKey)

      delta.totalRows++
      delta.counts[kind]++
      if (kind === 'new' && !c.email) delta.newWithoutEmail++
      if (report.sample.length < SAMPLE_SIZE) {
        report.sample.push({ rowNumber: c.rowNumber, kind, stored: storedView(c), reason: c.invalidReason })
      }
    }

    if (dryRun) return merge(report, delta)

    // Writes: contacts and their list memberships commit together, once per
    // chunk. (Commit latency, not row volume, dominates on a slow disk — one
    // fsync per chunk instead of one per statement.) skipDuplicates
    // (INSERT IGNORE) means a concurrent import that got there first costs us a
    // row, not the chunk — the shortfall is reported as "already exists" so the
    // buckets still add up.
    await prisma.$transaction(
      async (tx) => {
        let insertedIds = createIds
        if (toCreate.length) {
          const result = await tx.contact.createMany({
            skipDuplicates: true,
            data: toCreate.map((c, i) => ({
              id: createIds[i],
              email: c.email,
              identityKey: c.email ? null : c.identityKey,
              name: c.fields.name ?? null,
              organisation: c.fields.organisation ?? null,
              phone: c.fields.phone ?? null,
              // Derived, exactly as the contact form derives it, so an
              // imported row is reachable on WhatsApp without a second pass.
              phoneE164: contactPhoneE164(c.fields.phone ?? null, countryCode),
              city: c.fields.city ?? null,
              state: c.fields.state ?? null,
              type: c.fields.type ?? null,
              website: c.fields.website ?? null,
              source: c.fields.source ?? null,
              customFields: c.customFields ?? Prisma.DbNull,
              importBatchId: batch.id,
            })),
          })
          if (result.count !== toCreate.length) {
            const lost = toCreate.length - result.count
            delta.counts.new -= lost
            delta.counts.existing += lost
            insertedIds = (await tx.contact.findMany({ where: { id: { in: createIds } }, select: { id: true } })).map((r) => r.id)
            const inserted = new Set(insertedIds)
            delta.newWithoutEmail -= toCreate.filter((c, i) => !c.email && !inserted.has(createIds[i])).length
          }
        }

        if (listId) {
          const members = [...insertedIds, ...existingIds]
          if (members.length) {
            const added = await tx.contactListMember.createMany({
              skipDuplicates: true,
              data: members.map((contactId) => ({ listId, contactId, importBatchId: batch.id })),
            })
            delta.listMembersAdded += added.count
          }
        }
      },
      { timeout: 120_000, maxWait: 10_000 }
    )
    merge(report, delta)
  }

  const stream = await openStoredFile(batch)
  for await (const row of readRows(stream, format)) {
    if (!headers) {
      headers = normaliseHeaders(row)
      validateMapping(mapping, headers)
      continue
    }
    // Wholly blank rows (",,,,") carry nothing, but are still rows in the file.
    chunk.push(row)
    if (chunk.length >= CHUNK_SIZE) await flush()
  }
  if (!headers) throw new UserError(400, 'The file is empty.')
  await flush()

  report.durationMs = Date.now() - started
  return report
}

// ---------------------------------------------------------------------------
// Preview / commit / undo
// ---------------------------------------------------------------------------

async function getBatch(id: string) {
  const batch = await prisma.importBatch.findUnique({ where: { id } })
  if (!batch) throw new UserError(404, 'Import not found')
  return batch
}

export async function previewImport(id: string, mapping: ImportMapping): Promise<ImportReport> {
  const batch = await getBatch(id)
  if (batch.status !== ImportStatus.UPLOADED) throw new UserError(409, 'This import has already been run.')
  return runImport({ batch, mapping, dryRun: true, report: emptyReport() })
}

export async function commitImport(
  actorId: string,
  id: string,
  input: { mapping: ImportMapping; listId?: string | null; newListName?: string | null },
  req: Request
): Promise<ImportReport> {
  const batch = await getBatch(id)
  // Claim the batch atomically so a double-click cannot import twice.
  const claimed = await prisma.importBatch.updateMany({
    where: { id, status: ImportStatus.UPLOADED },
    data: { status: ImportStatus.IMPORTING },
  })
  if (claimed.count === 0) throw new UserError(409, 'This import has already been run.')

  const release = () => prisma.importBatch.update({ where: { id }, data: { status: ImportStatus.UPLOADED } }).catch(() => {})
  const report = emptyReport()

  try {
    // Fail on a bad mapping before anything is created, and leave it retryable.
    validateMapping(input.mapping, batch.headers as string[])

    let listId = input.listId ?? null
    let listCreated = false
    if (listId) {
      if (!(await prisma.contactList.findUnique({ where: { id: listId }, select: { id: true } }))) {
        throw new UserError(400, 'The selected list no longer exists.')
      }
    } else if (input.newListName) {
      try {
        listId = (await prisma.contactList.create({ data: { name: input.newListName }, select: { id: true } })).id
        listCreated = true
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw new UserError(409, `A list named "${input.newListName}" already exists — pick it from the list menu instead.`)
        }
        throw err
      }
    }
    await prisma.importBatch.update({ where: { id }, data: { mapping: input.mapping, listId, listCreated } })

    try {
      await runImport({ batch, mapping: input.mapping, dryRun: false, listId, report })
    } catch (err) {
      // Part of the file may already be written. Keep the batch as FAILED with
      // the counts so far — it stays undoable, which removes exactly that part.
      await prisma.importBatch.update({
        where: { id },
        data: { ...countsData(report), status: ImportStatus.FAILED, error: (err instanceof Error ? err.message : String(err)).slice(0, 1000), completedAt: new Date() },
      })
      throw err
    }

    await prisma.importBatch.update({
      where: { id },
      data: { ...countsData(report), status: ImportStatus.COMPLETED, completedAt: new Date(), error: null },
    })
    await rememberMapping(batch.headerSignature, input.mapping)
    await writeAudit({
      action: 'import.commit',
      userId: actorId,
      entity: 'ImportBatch',
      entityId: id,
      meta: { filename: batch.filename, ...report.counts, newWithoutEmail: report.newWithoutEmail, listId, durationMs: report.durationMs },
      req,
    })
    return report
  } catch (err) {
    // Validation-type failures happen before any write: put the batch back.
    if (report.totalRows === 0) await release()
    throw err
  }
}

function countsData(r: ImportReport) {
  return {
    totalRows: r.totalRows,
    createdCount: r.counts.new,
    duplicateInFile: r.counts.duplicate_in_file,
    alreadyExisting: r.counts.existing,
    invalidCount: r.counts.invalid,
    suppressedCount: r.counts.suppressed,
    createdWithoutEmail: r.newWithoutEmail,
    listMembersAdded: r.listMembersAdded,
    durationMs: r.durationMs,
  }
}

/** What undoing a batch would remove, for the confirmation dialog. */
export async function undoPreview(id: string) {
  const batch = await getBatch(id)
  const [contacts, memberships] = await Promise.all([
    prisma.contact.count({ where: { importBatchId: id } }),
    prisma.contactListMember.count({ where: { importBatchId: id } }),
  ])
  return { batch, contacts, memberships, listName: batch.listCreated && batch.listId ? (await prisma.contactList.findUnique({ where: { id: batch.listId }, select: { name: true } }))?.name ?? null : null }
}

/**
 * Delete exactly what this batch created: its contacts, and the list
 * memberships it added. Contacts that existed before, and memberships that
 * existed before, are never touched. One transaction — it all goes or none does.
 */
export async function undoImport(actorId: string, id: string, req: Request) {
  const batch = await getBatch(id)
  if (batch.status !== ImportStatus.COMPLETED && batch.status !== ImportStatus.FAILED) {
    throw new UserError(409, batch.status === ImportStatus.UNDONE ? 'This import was already undone.' : 'This import cannot be undone.')
  }

  const result = await prisma.$transaction(
    async (tx) => {
      const claimed = await tx.importBatch.updateMany({
        where: { id, status: { in: [ImportStatus.COMPLETED, ImportStatus.FAILED] } },
        data: { status: ImportStatus.UNDONE, undoneAt: new Date() },
      })
      if (claimed.count === 0) throw new UserError(409, 'This import was already undone.')

      const memberships = await tx.contactListMember.deleteMany({ where: { importBatchId: id } })
      const contacts = await tx.contact.deleteMany({ where: { importBatchId: id } })

      // A list this import created goes with it — but only if nobody has added
      // to it since; a list people are using is never deleted by an undo.
      let listDeleted = false
      if (batch.listCreated && batch.listId) {
        const left = await tx.contactListMember.count({ where: { listId: batch.listId } })
        if (left === 0) listDeleted = (await tx.contactList.deleteMany({ where: { id: batch.listId } })).count > 0
      }
      await writeAudit(
        { action: 'import.undo', userId: actorId, entity: 'ImportBatch', entityId: id, meta: { filename: batch.filename, contactsDeleted: contacts.count, membershipsRemoved: memberships.count, listDeleted }, req },
        tx
      )
      return { contactsDeleted: contacts.count, membershipsRemoved: memberships.count, listDeleted }
    },
    { timeout: 120_000, maxWait: 10_000 }
  )
  return result
}

/** Discard an upload that was never committed: remove the row and the stored file. */
export async function discardImport(actorId: string, id: string, req: Request) {
  const batch = await getBatch(id)
  if (batch.status !== ImportStatus.UPLOADED) throw new UserError(409, 'Only an import that has not run yet can be discarded.')
  await prisma.importBatch.delete({ where: { id } })
  await deleteFile(batch.storageUrl).catch((err) => console.error('[import] could not delete stored file:', err))
  await writeAudit({ action: 'import.discard', userId: actorId, entity: 'ImportBatch', entityId: id, meta: { filename: batch.filename }, req })
}

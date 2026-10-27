// lib/validation/import.ts — the import wizard's request shapes and result types.

import { z } from 'zod'
import { CONTACT_FIELD_KEYS, CONTACT_FIELD_LABELS, type ContactFieldKey } from '@/lib/validation/contacts'

export const IMPORT_TARGETS = [...CONTACT_FIELD_KEYS, 'custom', 'skip'] as const
export type ImportTarget = (typeof IMPORT_TARGETS)[number]

/** header -> where its values go. `custom` keeps the column under its own header name. */
export const importMappingSchema = z.record(z.string().min(1).max(300), z.enum(IMPORT_TARGETS))
export type ImportMapping = z.infer<typeof importMappingSchema>

export const importRunSchema = z.object({
  mapping: importMappingSchema,
  /** Existing list to add every imported contact to. */
  listId: z.string().min(1).max(40).nullable().optional(),
  /** …or create a new one. Ignored when listId is set. */
  newListName: z.string().trim().max(150).nullable().optional(),
})
export type ImportRunInput = z.infer<typeof importRunSchema>

export const IMPORT_TARGET_LABELS: Record<ImportTarget, string> = {
  ...CONTACT_FIELD_LABELS,
  custom: 'Custom field (keep as-is)',
  skip: 'Ignore this column',
}

/** Why a row was set aside. */
export type RowKind = 'new' | 'duplicate_in_file' | 'existing' | 'invalid' | 'suppressed'

export const ROW_KIND_LABELS: Record<RowKind, string> = {
  new: 'New',
  duplicate_in_file: 'Duplicate in file',
  existing: 'Already exists',
  invalid: 'Invalid',
  suppressed: 'Suppressed',
}

export interface SampleRow {
  rowNumber: number
  kind: RowKind
  /** The contact exactly as it would be stored. */
  stored: Partial<Record<ContactFieldKey, string | null>> & { customFields: Record<string, string> | null }
  /** Only for invalid rows. */
  reason?: string
}

export interface ProblemRow {
  rowNumber: number
  reason: string
  value: string
}

export interface ImportReport {
  totalRows: number
  counts: Record<RowKind, number>
  /** Of counts.new, how many have no email address. */
  newWithoutEmail: number
  sample: SampleRow[]
  /** First few invalid rows, with why. */
  problems: ProblemRow[]
  /** Only on commit. */
  listMembersAdded: number
  durationMs: number
}

export function emptyReport(): ImportReport {
  return {
    totalRows: 0,
    counts: { new: 0, duplicate_in_file: 0, existing: 0, invalid: 0, suppressed: 0 },
    newWithoutEmail: 0,
    sample: [],
    problems: [],
    listMembersAdded: 0,
    durationMs: 0,
  }
}

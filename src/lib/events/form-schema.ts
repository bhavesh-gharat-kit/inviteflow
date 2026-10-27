// lib/events/form-schema.ts — the response form's contract.
//
// `Event.formSchema` is the single description of what an invitee may submit.
// Three places read it and they must never disagree:
//
//   the builder    writes it (validated here before it reaches the database)
//   the public page renders the fields from it
//   the API        validates the posted answers against it — the posted shape
//                  is never trusted, not even its key set
//
// Because the public endpoint is unauthenticated, validation here is the only
// thing standing between a stranger's POST body and the database. The rules:
//
//   • a key that is not in the schema is rejected outright, never stored;
//   • every value is coerced and bounded by its field's declared type;
//   • the stored schema is re-validated on the way OUT too, so a row edited by
//     hand (or written by an older version) cannot make the renderer or the
//     validator behave unexpectedly — a schema that no longer parses degrades
//     to "no fields" rather than to "anything goes".

import { z } from 'zod'

/** Hard caps. Generous for a real form, small enough that a JSON column cannot be used as storage. */
export const MAX_FIELDS = 25
export const MAX_OPTIONS = 50
export const MAX_TEXT_LENGTH = 2_000
export const MAX_TEXTAREA_LENGTH = 5_000
export const MAX_LABEL_LENGTH = 150
export const MAX_NUMBER = 1_000_000

export const FIELD_TYPES = ['text', 'textarea', 'number', 'select', 'file'] as const
export type RsvpFieldType = (typeof FIELD_TYPES)[number]

export const FIELD_TYPE_LABELS: Record<RsvpFieldType, string> = {
  text: 'Short text',
  textarea: 'Long text',
  number: 'Number',
  select: 'Choose one',
  file: 'File upload',
}

/**
 * Two keys are reserved. They behave like any other field in the builder and on
 * the page, but their answers are ALSO copied into their own columns on
 * `RsvpResponse`, because the dashboard, the capacity line and the XLSX export
 * all want them as columns rather than as JSON.
 */
export const RESERVED_KEYS = { teamName: 'teamName', participantCount: 'participantCount' } as const

/** A field key: lowerCamel-ish, no dots, so it is safe as a form input name and an export header. */
const KEY = /^[a-z][A-Za-z0-9_]{0,39}$/

export const rsvpFieldSchema = z
  .object({
    key: z.string().regex(KEY, 'Keys start with a lowercase letter: letters, digits and _ only'),
    label: z.string().trim().min(1, 'Every field needs a label').max(MAX_LABEL_LENGTH),
    type: z.enum(FIELD_TYPES),
    required: z.boolean().default(false),
    help: z.string().trim().max(300).default(''),
    /** `select` only. */
    options: z.array(z.string().trim().min(1).max(120)).max(MAX_OPTIONS).default([]),
    /** `number` only. */
    min: z.number().int().min(0).max(MAX_NUMBER).nullable().default(null),
    max: z.number().int().min(0).max(MAX_NUMBER).nullable().default(null),
  })
  .refine((f) => f.type !== 'select' || f.options.length > 0, {
    message: 'A "choose one" field needs at least one option',
    path: ['options'],
  })
  .refine((f) => f.min === null || f.max === null || f.min <= f.max, {
    message: 'Minimum cannot be above maximum',
    path: ['max'],
  })
  .refine((f) => f.key !== RESERVED_KEYS.participantCount || f.type === 'number', {
    message: '"participantCount" is reserved for a number field',
    path: ['type'],
  })
  .refine((f) => f.key !== RESERVED_KEYS.teamName || f.type === 'text', {
    message: '"teamName" is reserved for a short-text field',
    path: ['type'],
  })

export type RsvpField = z.output<typeof rsvpFieldSchema>

export const rsvpFormSchema = z
  .object({
    version: z.literal(1).default(1),
    fields: z.array(rsvpFieldSchema).max(MAX_FIELDS),
  })
  .refine((s) => new Set(s.fields.map((f) => f.key)).size === s.fields.length, {
    message: 'Two fields share the same key',
    path: ['fields'],
  })
  // One upload is enough for the roster case, and each one is a file a stranger
  // chose. More than one multiplies that risk for no benefit we need yet.
  .refine((s) => s.fields.filter((f) => f.type === 'file').length <= 1, {
    message: 'Only one file-upload field per form',
    path: ['fields'],
  })

export type RsvpFormSchema = z.output<typeof rsvpFormSchema>

export const EMPTY_FORM: RsvpFormSchema = { version: 1, fields: [] }

/**
 * Read a stored `formSchema` back. Never throws: a malformed row degrades to an
 * empty form, which means "accept/decline only" rather than "accept anything".
 */
export function parseFormSchema(stored: unknown): RsvpFormSchema {
  const parsed = rsvpFormSchema.safeParse(stored)
  if (parsed.success) return parsed.data
  console.error('[events] stored formSchema is not valid, falling back to an empty form')
  return EMPTY_FORM
}

/** Starter forms, so "create an event" does not begin at a blank builder. */
export function starterForm(type: string): RsvpFormSchema {
  const teamName: RsvpField = {
    key: RESERVED_KEYS.teamName,
    label: 'Team name',
    type: 'text',
    required: true,
    help: '',
    options: [],
    min: null,
    max: null,
  }
  const participants: RsvpField = {
    key: RESERVED_KEYS.participantCount,
    label: 'Number of participants',
    type: 'number',
    required: true,
    help: '',
    options: [],
    min: 1,
    max: 500,
  }
  const notes: RsvpField = {
    key: 'notes',
    label: 'Anything we should know?',
    type: 'textarea',
    required: false,
    help: 'Dietary needs, travel, accessibility — optional.',
    options: [],
    min: null,
    max: null,
  }
  const roster: RsvpField = {
    key: 'roster',
    label: 'Team roster',
    type: 'file',
    required: false,
    help: 'PDF, DOCX, XLSX, CSV or a photo. Optional — you can send it later.',
    options: [],
    min: null,
    max: null,
  }

  switch (type) {
    case 'HACKATHON':
    case 'TOURNAMENT':
      return { version: 1, fields: [teamName, participants, roster, notes] }
    case 'WEBINAR':
    case 'SEMINAR':
      return { version: 1, fields: [participants, notes] }
    default:
      return { version: 1, fields: [notes] }
  }
}

// ---------------------------------------------------------------------------
// Validating what an invitee posted
// ---------------------------------------------------------------------------

export type AnswerValue = string | number

export interface ValidatedAnswers {
  answers: Record<string, AnswerValue>
  teamName: string | null
  participantCount: number | null
}

export interface AnswerErrors {
  /** field key -> message. Shown next to the field on the public page. */
  [key: string]: string
}

export type AnswerResult = { ok: true; value: ValidatedAnswers } | { ok: false; errors: AnswerErrors }

/**
 * Check a posted answer map against the event's schema.
 *
 * Driven by the SCHEMA, not by the posted object: the loop is over the declared
 * fields, so an extra key in the body is never read, never stored and never
 * reaches the database. `file` fields carry no value here — the upload is
 * handled separately — but a required one still has to be satisfied, which the
 * caller reports through `fileProvided`.
 */
export function validateAnswers(
  schema: RsvpFormSchema,
  posted: unknown,
  opts: { fileProvided?: boolean } = {}
): AnswerResult {
  const body: Record<string, unknown> =
    posted && typeof posted === 'object' && !Array.isArray(posted) ? (posted as Record<string, unknown>) : {}

  const errors: AnswerErrors = {}
  const answers: Record<string, AnswerValue> = {}

  for (const field of schema.fields) {
    if (field.type === 'file') {
      if (field.required && !opts.fileProvided) errors[field.key] = `${field.label} is required`
      continue
    }

    const raw = body[field.key]
    const text = raw === null || raw === undefined ? '' : typeof raw === 'string' ? raw.trim() : String(raw).trim()

    if (text === '') {
      if (field.required) errors[field.key] = `${field.label} is required`
      continue
    }

    switch (field.type) {
      case 'text':
      case 'textarea': {
        const limit = field.type === 'text' ? MAX_TEXT_LENGTH : MAX_TEXTAREA_LENGTH
        if (text.length > limit) {
          errors[field.key] = `${field.label} is too long (at most ${limit.toLocaleString('en-IN')} characters)`
          continue
        }
        // Control characters would survive escaping and make a mess of the
        // export; ordinary newlines and tabs are kept.
        answers[field.key] = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        break
      }
      case 'number': {
        const n = Number(text)
        if (!Number.isFinite(n) || !Number.isInteger(n)) {
          errors[field.key] = `${field.label} must be a whole number`
          continue
        }
        const lo = field.min ?? 0
        const hi = field.max ?? MAX_NUMBER
        if (n < lo || n > hi) {
          errors[field.key] = `${field.label} must be between ${lo} and ${hi}`
          continue
        }
        answers[field.key] = n
        break
      }
      case 'select': {
        // Membership, not just type: the posted string has to be one of ours.
        if (!field.options.includes(text)) {
          errors[field.key] = `Choose one of the options for ${field.label}`
          continue
        }
        answers[field.key] = text
        break
      }
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  const team = answers[RESERVED_KEYS.teamName]
  const count = answers[RESERVED_KEYS.participantCount]
  return {
    ok: true,
    value: {
      answers,
      teamName: typeof team === 'string' ? team.slice(0, 200) : null,
      participantCount: typeof count === 'number' ? count : null,
    },
  }
}

/** Column order for the responses table and the XLSX export. */
export function answerColumns(schema: RsvpFormSchema): { key: string; label: string; type: RsvpFieldType }[] {
  return schema.fields.map((f) => ({ key: f.key, label: f.label, type: f.type }))
}

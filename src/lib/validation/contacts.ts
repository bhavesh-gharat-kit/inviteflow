// lib/validation/contacts.ts — shared by the contact forms, the import wizard
// and their API routes. Imported by client components, so no @prisma/client.

import { z } from 'zod'

/** The platform fields a CSV column can be mapped to (besides custom / skip). */
export const CONTACT_FIELD_KEYS = [
  'email',
  'name',
  'organisation',
  'phone',
  'city',
  'state',
  'type',
  'website',
  'source',
] as const
export type ContactFieldKey = (typeof CONTACT_FIELD_KEYS)[number]

export const CONTACT_FIELD_LABELS: Record<ContactFieldKey, string> = {
  email: 'Email',
  name: 'Contact name',
  organisation: 'Organisation',
  phone: 'Phone',
  city: 'City',
  state: 'State',
  type: 'Type',
  website: 'Website',
  source: 'Source',
}

/** Mirrors the VarChar widths in schema.prisma; longer values are truncated on import. */
export const FIELD_LIMITS: Record<ContactFieldKey, number> = {
  email: 190,
  name: 190,
  organisation: 255,
  phone: 60,
  city: 120,
  state: 120,
  type: 120,
  website: 500,
  source: 120,
}

export const CONTACT_STATUSES = ['ACTIVE', 'ARCHIVED'] as const

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null)

const customFieldsSchema = z
  .record(z.string().trim().min(1).max(100), z.string().trim().max(2000))
  .refine((r) => Object.keys(r).length <= 50, 'At most 50 custom fields')
  .optional()
  .transform((r) => {
    const entries = Object.entries(r ?? {}).filter(([, v]) => v !== '')
    return entries.length ? Object.fromEntries(entries) : null
  })

export const contactInputSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(190)
      .transform((v) => (v === '' ? null : v))
      .nullable()
      .optional()
      .transform((v) => v ?? null)
      .refine((v) => v === null || z.email().safeParse(v).success, 'Enter a valid email address'),
    name: optionalText(FIELD_LIMITS.name),
    organisation: optionalText(FIELD_LIMITS.organisation),
    phone: optionalText(FIELD_LIMITS.phone),
    city: optionalText(FIELD_LIMITS.city),
    state: optionalText(FIELD_LIMITS.state),
    type: optionalText(FIELD_LIMITS.type),
    website: optionalText(FIELD_LIMITS.website),
    source: optionalText(FIELD_LIMITS.source),
    status: z.enum(CONTACT_STATUSES).optional().default('ACTIVE'),
    customFields: customFieldsSchema,
  })
  .refine((c) => c.email || c.name || c.organisation || c.phone || c.website, {
    message: 'Enter an email, or at least a name, organisation, phone or website',
    path: ['email'],
  })
// z.input: what the form holds; z.infer (output): what the API stores.
export type ContactFormValues = z.input<typeof contactInputSchema>
export type ContactInput = z.output<typeof contactInputSchema>

/** /contacts?q=&state=&city=&type=&source=&list=&email=&status=&page= */
export const contactListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  state: z.string().trim().max(120).optional().catch(undefined),
  city: z.string().trim().max(120).optional().catch(undefined),
  type: z.string().trim().max(120).optional().catch(undefined),
  source: z.string().trim().max(120).optional().catch(undefined),
  list: z.string().trim().max(40).optional().catch(undefined),
  email: z.enum(['has', 'none']).optional().catch(undefined),
  status: z.enum(CONTACT_STATUSES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(1_000_000).catch(1),
})
export type ContactListQuery = z.infer<typeof contactListQuerySchema>

/** The filter part of a query (no paging) — what "add all matching to a list" and export take. */
export type ContactFilter = Omit<ContactListQuery, 'page'>

export const contactFilterSchema = contactListQuerySchema.omit({ page: true })

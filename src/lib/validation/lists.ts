// lib/validation/lists.ts — contact lists and suppression, shared client/server.

import { z } from 'zod'
import { contactFilterSchema } from '@/lib/validation/contacts'

export const listInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(150, 'At most 150 characters'),
  description: z
    .string()
    .trim()
    .max(500, 'At most 500 characters')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null),
})
export type ListFormValues = z.input<typeof listInputSchema>
export type ListInput = z.output<typeof listInputSchema>

export const LIST_PAGE_SIZE = 25

export const listMembersQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(1_000_000).catch(1),
})

/** Add members by id, or every contact matching a filter. */
export const addMembersSchema = z.union([
  z.object({ contactIds: z.array(z.string().min(1).max(40)).min(1).max(5000) }),
  z.object({ filter: contactFilterSchema }),
])
export const removeMembersSchema = z.object({ contactIds: z.array(z.string().min(1).max(40)).min(1).max(5000) })

// ---------------------------------------------------------------------------
// Suppression
// ---------------------------------------------------------------------------

export const SUPPRESSION_REASONS = ['UNSUBSCRIBED', 'BOUNCED', 'COMPLAINED', 'MANUAL', 'INVALID'] as const
export type SuppressionReasonValue = (typeof SUPPRESSION_REASONS)[number]

export const SUPPRESSION_REASON_LABELS: Record<SuppressionReasonValue, string> = {
  UNSUBSCRIBED: 'Unsubscribed',
  BOUNCED: 'Bounced',
  COMPLAINED: 'Complained',
  MANUAL: 'Manual',
  INVALID: 'Invalid address',
}

export const SUPPRESSION_PAGE_SIZE = 25

/** One or many addresses, separated by whitespace, commas or semicolons. */
export const addSuppressionSchema = z.object({
  emails: z.string().trim().min(1, 'Enter at least one email address').max(200_000),
  reason: z.enum(SUPPRESSION_REASONS).default('MANUAL'),
  note: z
    .string()
    .trim()
    .max(500, 'At most 500 characters')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null),
})
export type AddSuppressionValues = z.input<typeof addSuppressionSchema>

export const suppressionQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  reason: z.enum(SUPPRESSION_REASONS).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(1_000_000).catch(1),
})
export type SuppressionQuery = z.infer<typeof suppressionQuerySchema>

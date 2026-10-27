// lib/validation/sequences.ts — shared by the sequence form and its API routes.

import { z } from 'zod'

export const SEQUENCE_PAGE_SIZE = 20
export const ENROLLMENT_PAGE_SIZE = 25

/**
 * Hard ceilings, enforced here and again by the evaluator. "Emailing someone
 * five times" is the failure this phase exists to prevent, so no sequence may be
 * configured to go past these even if the form is bypassed.
 */
export const MAX_STEPS = 5
export const MAX_FOLLOWUPS_CEILING = 5
export const MAX_OFFSET_DAYS = 90

export const CONDITIONS = ['ALWAYS', 'NO_OPEN', 'NO_CLICK', 'NO_RSVP'] as const
export type ConditionValue = (typeof CONDITIONS)[number]

export const CONDITION_LABELS: Record<ConditionValue, string> = {
  ALWAYS: 'Always send',
  NO_OPEN: "Hasn't opened anything",
  NO_CLICK: "Hasn't clicked anything",
  NO_RSVP: "Hasn't responded to the event",
}

export const STOP_REASONS = [
  'UNSUBSCRIBED',
  'SUPPRESSED',
  'BOUNCED',
  'DELIVERY_FAILED',
  'RSVP',
  'FINISHED',
  'MAX_FOLLOWUPS',
  'CONTACT_UNAVAILABLE',
  'MANUAL',
] as const
export type StopReasonValue = (typeof STOP_REASONS)[number]

export const STOP_REASON_LABELS: Record<StopReasonValue, string> = {
  UNSUBSCRIBED: 'Unsubscribed',
  SUPPRESSED: 'Suppressed',
  BOUNCED: 'Bounced',
  DELIVERY_FAILED: 'Delivery failed',
  RSVP: 'Responded (RSVP)',
  FINISHED: 'Sequence finished',
  MAX_FOLLOWUPS: 'Follow-up limit reached',
  CONTACT_UNAVAILABLE: 'Contact unavailable',
  MANUAL: 'Stopped by a person',
}

const stepSchema = z.object({
  offsetDays: z.coerce.number().int('Whole days only').min(0, 'Cannot be negative').max(MAX_OFFSET_DAYS, `At most ${MAX_OFFSET_DAYS} days`),
  condition: z.enum(CONDITIONS),
  templateId: z.string().min(1, 'Choose a template'),
})

export type StepInput = z.infer<typeof stepSchema>

export const sequenceInputSchema = z.object({
    name: z.string().trim().min(1, 'Name is required').max(150),
    description: z
      .string()
      .trim()
      .max(500)
      .nullable()
      .optional()
      .transform((v) => (v ? v : null)),
    campaignId: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v ? v : null)),
    eventId: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v ? v : null)),
    maxFollowUps: z.coerce.number().int().min(1, 'At least 1').max(MAX_FOLLOWUPS_CEILING, `At most ${MAX_FOLLOWUPS_CEILING}`),
    steps: z.array(stepSchema).min(1, 'Add at least one step').max(MAX_STEPS, `At most ${MAX_STEPS} steps`),
})

export type SequenceInput = z.infer<typeof sequenceInputSchema>

export const sequenceListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).catch(1).default(1),
})
export type SequenceListQuery = z.infer<typeof sequenceListQuerySchema>

export const enrolmentQuerySchema = z.object({
  status: z.enum(['ACTIVE', 'STOPPED']).optional().catch(undefined),
  reason: z.enum(STOP_REASONS).optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1).default(1),
})
export type EnrolmentQuery = z.infer<typeof enrolmentQuerySchema>

export const enrolInputSchema = z.object({ listId: z.string().min(1, 'Choose a list') })
export const activeInputSchema = z.object({ active: z.boolean() })

// lib/validation/events.ts — shared by the event forms and their API routes.

import { z } from 'zod'
import { rsvpFormSchema } from '@/lib/events/form-schema'

export const EVENT_PAGE_SIZE = 20
export const RESPONSE_PAGE_SIZE = 50

export const EVENT_TYPES = ['HACKATHON', 'TOURNAMENT', 'WEBINAR', 'SEMINAR', 'CUSTOM'] as const
export type EventTypeValue = (typeof EVENT_TYPES)[number]

export const EVENT_TYPE_LABELS: Record<EventTypeValue, string> = {
  HACKATHON: 'Hackathon',
  TOURNAMENT: 'Tournament',
  WEBINAR: 'Webinar',
  SEMINAR: 'Seminar',
  CUSTOM: 'Other',
}

export const INVITATION_STATUSES = ['INVITED', 'VIEWED', 'ACCEPTED', 'DECLINED', 'WAITLISTED'] as const
export type InvitationStatusValue = (typeof INVITATION_STATUSES)[number]

export const INVITATION_STATUS_LABELS: Record<InvitationStatusValue, string> = {
  INVITED: 'Invited',
  VIEWED: 'Opened',
  ACCEPTED: 'Accepted',
  DECLINED: 'Declined',
  WAITLISTED: 'Waitlisted',
}

export const INVITATION_STATUS_CLASSES: Record<InvitationStatusValue, string> = {
  INVITED: 'bg-slate-100 text-slate-700',
  VIEWED: 'bg-sky-50 text-sky-700',
  ACCEPTED: 'bg-green-50 text-green-700',
  DECLINED: 'bg-slate-100 text-slate-600',
  WAITLISTED: 'bg-amber-50 text-amber-700',
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .nullable()
    .optional()
    .transform((v) => (v == null || v === '' ? null : v))

const optionalDate = z.coerce
  .date()
  .nullable()
  .optional()
  .catch(null)
  .transform((v) => v ?? null)

export const eventInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200, 'At most 200 characters'),
    type: z.enum(EVENT_TYPES).default('CUSTOM'),
    description: optionalText(5_000),
    startsAt: z.coerce.date({ error: 'Pick a start date and time' }),
    endsAt: optionalDate,
    venue: optionalText(255),
    city: optionalText(120),
    /** Blank = unlimited. Counted in accepted invitations, not participants. */
    capacity: z.coerce.number().int().min(1).max(1_000_000).nullable().optional().default(null),
    registrationDeadline: optionalDate,
    bannerUrl: optionalText(1_000),
    bannerPath: optionalText(1_000),
    formSchema: rsvpFormSchema,
  })
  .refine((v) => v.endsAt === null || v.endsAt.getTime() >= v.startsAt.getTime(), {
    message: 'The end must be after the start',
    path: ['endsAt'],
  })
  .refine((v) => v.registrationDeadline === null || v.registrationDeadline.getTime() <= v.startsAt.getTime(), {
    message: 'The registration deadline cannot be after the event starts',
    path: ['registrationDeadline'],
  })

export type EventFormValues = z.input<typeof eventInputSchema>
export type EventInput = z.output<typeof eventInputSchema>

export const eventListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  type: z.enum(EVENT_TYPES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
})
export type EventListQuery = z.infer<typeof eventListQuerySchema>

export const responseQuerySchema = z.object({
  status: z.enum(INVITATION_STATUSES).optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
})
export type ResponseQuery = z.infer<typeof responseQuerySchema>

/** Manual moves a manager can make from the responses dashboard. */
export const invitationActionSchema = z.object({
  action: z.enum(['promote']),
})

// ---------------------------------------------------------------------------
// The public submission
// ---------------------------------------------------------------------------

/**
 * The envelope of an RSVP POST. The ANSWERS are deliberately not described
 * here — they are validated against the event's own `formSchema` by
 * `validateAnswers()`, because no static schema can know what this event asks.
 * This only bounds what the envelope itself may contain.
 */
export const rsvpSubmitSchema = z.object({
  response: z.enum(['ACCEPT', 'DECLINE']),
  /** Field key -> posted value, as sent by the public form. Unknown keys are dropped by validateAnswers(). */
  answers: z.record(z.string().max(40), z.union([z.string().max(10_000), z.number(), z.null()])).default({}),
  /** Set when the invitee ticked "remove the file I uploaded before". */
  removeFile: z.boolean().default(false),
})
export type RsvpSubmitInput = z.output<typeof rsvpSubmitSchema>

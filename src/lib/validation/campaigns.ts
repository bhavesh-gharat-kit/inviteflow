// lib/validation/campaigns.ts — shared by the campaign forms and their API routes.

import { z } from 'zod'

export const CAMPAIGN_PAGE_SIZE = 20
export const FAILURE_SAMPLE_SIZE = 20

export const CAMPAIGN_STATUSES = ['DRAFT', 'SCHEDULED', 'SENDING', 'PAUSED', 'COMPLETED', 'CANCELLED', 'FAILED'] as const
export type CampaignStatusValue = (typeof CAMPAIGN_STATUSES)[number]

export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatusValue, string> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled',
  SENDING: 'Sending',
  PAUSED: 'Paused',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  FAILED: 'Failed',
}

/** Tailwind classes per status, declared once so list and detail agree. */
export const CAMPAIGN_STATUS_CLASSES: Record<CampaignStatusValue, string> = {
  DRAFT: 'bg-slate-100 text-slate-700',
  SCHEDULED: 'bg-sky-50 text-sky-700',
  SENDING: 'bg-indigo-50 text-indigo-700',
  PAUSED: 'bg-amber-50 text-amber-700',
  COMPLETED: 'bg-green-50 text-green-700',
  CANCELLED: 'bg-slate-100 text-slate-600',
  FAILED: 'bg-red-50 text-red-700',
}

const optionalEmail = z
  .string()
  .trim()
  .max(190, 'At most 190 characters')
  .refine((v) => v === '' || z.email().safeParse(v).success, 'Enter a valid email address')
  .transform((v) => (v === '' ? null : v.toLowerCase()))
  .nullable()
  .optional()
  .transform((v) => v ?? null)

const optionalName = z
  .string()
  .trim()
  .max(150, 'At most 150 characters')
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional()
  .transform((v) => v ?? null)

/**
 * react-hook-form submits an untouched input as '', and z.coerce turns that into
 * an Invalid Date or 0. Blank means "not set" — without this, "Send now" fails on
 * the hidden date field and the submit button appears to do nothing.
 */
const blankToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v)

export const campaignInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200, 'At most 200 characters'),
    templateId: z.string().min(1, 'Pick a template').max(40),
    /**
     * Optional. Attaching an event is what turns a campaign into an
     * invitation: {{event.*}} get their values and {{rsvp_url}} resolves to a
     * unique /rsvp/<token> per recipient.
     */
    eventId: z
      .string()
      .trim()
      .max(40)
      .nullable()
      .optional()
      .transform((v) => (v == null || v === '' ? null : v)),
    /** Audience = the union of these lists. */
    listIds: z.array(z.string().min(1).max(40)).min(1, 'Pick at least one list').max(50),
    attachmentIds: z.array(z.string().min(1).max(40)).max(5).optional().default([]),
    fromName: optionalName,
    fromEmail: optionalEmail,
    replyTo: optionalEmail,
    sendMode: z.enum(['now', 'schedule']).default('now'),
    /** Required when sendMode is 'schedule'. */
    scheduledAt: z.preprocess(blankToNull, z.coerce.date().nullable()).optional().default(null),
    /** Per-campaign { delayMs, batchSize }. Caps stay global on purpose. */
    delayMsOverride: z.preprocess(blankToNull, z.coerce.number().int().min(0).max(600_000).nullable()).optional().default(null),
    batchSizeOverride: z.preprocess(blankToNull, z.coerce.number().int().min(1).max(1_000).nullable()).optional().default(null),
  })
  .refine((v) => v.sendMode !== 'schedule' || v.scheduledAt !== null, {
    message: 'Pick a date and time to send',
    path: ['scheduledAt'],
  })

export type CampaignFormValues = z.input<typeof campaignInputSchema>
export type CampaignInput = z.output<typeof campaignInputSchema>

/**
 * The launch gate. `confirmCount` is the recipient count the person typed into
 * the confirmation modal — the successor to the Python pipeline's
 * `Type "SEND" to proceed`. It is re-checked against a freshly resolved
 * audience on the server, so a stale preview cannot authorise a send.
 */
export const campaignLaunchSchema = z.object({
  confirmCount: z.coerce.number().int().min(0),
})
export type CampaignLaunchInput = z.infer<typeof campaignLaunchSchema>

export const campaignActionSchema = z.object({
  action: z.enum(['pause', 'resume', 'cancel']),
})
export type CampaignAction = z.infer<typeof campaignActionSchema>['action']

export const campaignListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(CAMPAIGN_STATUSES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
})
export type CampaignListQuery = z.infer<typeof campaignListQuerySchema>

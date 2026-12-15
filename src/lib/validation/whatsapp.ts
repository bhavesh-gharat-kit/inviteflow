// lib/validation/whatsapp.ts — shared by the WhatsApp forms and their API routes.

import { z } from 'zod'

export const WA_CAMPAIGN_PAGE_SIZE = 20
export const WA_TEMPLATE_PAGE_SIZE = 20
export const WA_OPT_OUT_PAGE_SIZE = 50
export const WA_FAILURE_SAMPLE_SIZE = 20

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export const WA_TEMPLATE_STATUSES = ['LOCAL', 'PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED'] as const
export type WaTemplateStatusValue = (typeof WA_TEMPLATE_STATUSES)[number]

export const WA_TEMPLATE_STATUS_LABELS: Record<WaTemplateStatusValue, string> = {
  LOCAL: 'Not submitted',
  PENDING: 'In review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  PAUSED: 'Paused by Meta',
  DISABLED: 'Disabled',
}

export const WA_TEMPLATE_STATUS_CLASSES: Record<WaTemplateStatusValue, string> = {
  LOCAL: 'bg-slate-100 text-slate-700',
  PENDING: 'bg-sky-50 text-sky-700',
  APPROVED: 'bg-green-50 text-green-700',
  REJECTED: 'bg-red-50 text-red-700',
  PAUSED: 'bg-amber-50 text-amber-700',
  DISABLED: 'bg-slate-100 text-slate-600',
}

export const WA_CATEGORIES = ['MARKETING', 'UTILITY', 'AUTHENTICATION'] as const
export const WA_CATEGORY_LABELS: Record<(typeof WA_CATEGORIES)[number], string> = {
  MARKETING: 'Marketing',
  UTILITY: 'Utility',
  AUTHENTICATION: 'Authentication',
}

export const WA_HEADER_FORMATS = ['NONE', 'TEXT', 'IMAGE', 'DOCUMENT', 'VIDEO'] as const
export const WA_HEADER_FORMAT_LABELS: Record<(typeof WA_HEADER_FORMATS)[number], string> = {
  NONE: 'No header',
  TEXT: 'Text header',
  IMAGE: 'Image header',
  DOCUMENT: 'Document header',
  VIDEO: 'Video header',
}

/**
 * Meta's own rule for a template name, enforced here so a rejection costs a
 * form error rather than a round trip and a day of review: lowercase letters,
 * digits and underscores only.
 */
export const waTemplateNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(512, 'At most 512 characters')
  .regex(/^[a-z0-9_]+$/, 'Lowercase letters, digits and underscores only — Meta rejects anything else')

/**
 * A language code as Meta writes them: "en", "en_US", "hi". Underscore, not
 * the hyphen of a BCP-47 tag, which is the commonest paste error.
 */
export const waLanguageSchema = z
  .string()
  .trim()
  .min(2, 'Required')
  .max(10)
  .regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, 'Meta language code, e.g. en, en_US or hi (underscore, not hyphen)')

/** Body text limits are Meta's: 1024 characters rendered, header 60, footer 60. */
export const waTemplateInputSchema = z
  .object({
    name: waTemplateNameSchema,
    language: waLanguageSchema,
    category: z.enum(WA_CATEGORIES).default('MARKETING'),
    headerFormat: z.enum(WA_HEADER_FORMATS).default('NONE'),
    headerText: z
      .string()
      .trim()
      .max(60, 'A header is at most 60 characters')
      .optional()
      .default('')
      .transform((v) => (v === '' ? null : v)),
    bodyText: z.string().trim().min(1, 'The message body is required').max(1024, 'At most 1024 characters'),
    footerText: z
      .string()
      .trim()
      .max(60, 'A footer is at most 60 characters')
      .optional()
      .default('')
      .transform((v) => (v === '' ? null : v)),
    /** Ordered merge expressions for the body's {{1}}…{{n}}. */
    paramMap: z.array(z.string().trim().max(200)).max(30).optional().default([]),
    headerParamMap: z.array(z.string().trim().max(200)).max(3).optional().default([]),
  })
  .refine((v) => v.headerFormat !== 'TEXT' || (v.headerText ?? '') !== '', {
    message: 'A text header needs some text',
    path: ['headerText'],
  })

export type WaTemplateFormValues = z.input<typeof waTemplateInputSchema>
export type WaTemplateInput = z.output<typeof waTemplateInputSchema>

export const waTemplateListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(WA_TEMPLATE_STATUSES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
})
export type WaTemplateListQuery = z.infer<typeof waTemplateListQuerySchema>

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

const blankToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v)

export const waCampaignInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200, 'At most 200 characters'),
    templateId: z.string().min(1, 'Pick a template').max(40),
    eventId: z
      .string()
      .trim()
      .max(40)
      .nullable()
      .optional()
      .transform((v) => (v == null || v === '' ? null : v)),
    listIds: z.array(z.string().min(1).max(40)).min(1, 'Pick at least one list').max(50),
    /** Required when the template has a media header. */
    headerMediaUrl: z
      .string()
      .trim()
      .max(1000)
      .optional()
      .default('')
      .refine((v) => v === '' || /^https:\/\/\S+$/i.test(v), 'Must be a public https URL that Meta can fetch')
      .transform((v) => (v === '' ? null : v)),
    /** Ordered merge expressions for dynamic URL buttons. */
    buttonParamMap: z.array(z.string().trim().max(200)).max(3).optional().default([]),
    sendMode: z.enum(['now', 'schedule']).default('now'),
    scheduledAt: z.preprocess(blankToNull, z.coerce.date().nullable()).optional().default(null),
    delayMsOverride: z.preprocess(blankToNull, z.coerce.number().int().min(0).max(600_000).nullable()).optional().default(null),
  })
  .refine((v) => v.sendMode !== 'schedule' || v.scheduledAt !== null, {
    message: 'Pick a date and time to send',
    path: ['scheduledAt'],
  })

export type WaCampaignFormValues = z.input<typeof waCampaignInputSchema>
export type WaCampaignInput = z.output<typeof waCampaignInputSchema>

/** The launch gate: the recipient count the person typed, re-checked server-side. */
export const waCampaignLaunchSchema = z.object({
  confirmCount: z.coerce.number().int().min(0),
})

export const waCampaignActionSchema = z.object({
  action: z.enum(['pause', 'resume', 'cancel']),
})
export type WaCampaignAction = z.infer<typeof waCampaignActionSchema>['action']

export const waCampaignListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(['DRAFT', 'SCHEDULED', 'SENDING', 'PAUSED', 'COMPLETED', 'CANCELLED', 'FAILED']).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
})
export type WaCampaignListQuery = z.infer<typeof waCampaignListQuerySchema>

// ---------------------------------------------------------------------------
// Message status, for the UI
// ---------------------------------------------------------------------------

export const WA_MESSAGE_STATUSES = ['PENDING', 'CLAIMED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED'] as const
export type WaMessageStatusValue = (typeof WA_MESSAGE_STATUSES)[number]

export const WA_MESSAGE_STATUS_LABELS: Record<WaMessageStatusValue, string> = {
  PENDING: 'Queued',
  CLAIMED: 'Sending',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  READ: 'Read',
  FAILED: 'Failed',
  SKIPPED: 'Skipped',
}

// ---------------------------------------------------------------------------
// Opt-outs
// ---------------------------------------------------------------------------

export const WA_OPT_OUT_REASONS = ['STOP_REPLY', 'MANUAL', 'UNDELIVERABLE', 'IMPORT'] as const
export const WA_OPT_OUT_REASON_LABELS: Record<(typeof WA_OPT_OUT_REASONS)[number], string> = {
  STOP_REPLY: 'Replied STOP',
  MANUAL: 'Added by hand',
  UNDELIVERABLE: 'Not reachable',
  IMPORT: 'Imported',
}

export const waOptOutInputSchema = z.object({
  phone: z.string().trim().min(6, 'Enter a phone number').max(60),
  reason: z.enum(['MANUAL', 'UNDELIVERABLE', 'IMPORT']).default('MANUAL'),
  note: z
    .string()
    .trim()
    .max(500)
    .optional()
    .default('')
    .transform((v) => (v === '' ? null : v)),
})
export type WaOptOutInput = z.output<typeof waOptOutInputSchema>

export const waOptOutListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  reason: z.enum(WA_OPT_OUT_REASONS).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
})
export type WaOptOutListQuery = z.infer<typeof waOptOutListQuerySchema>

/** Removing a STOP_REPLY opt-out takes an explicit acknowledgement. */
export const waOptOutDeleteSchema = z.object({
  force: z.coerce.boolean().optional().default(false),
})

// ---------------------------------------------------------------------------
// A one-off test send, from the Settings screen
// ---------------------------------------------------------------------------

export const waTestSendSchema = z.object({
  phone: z.string().trim().min(6, 'Enter a phone number').max(60),
  templateId: z.string().min(1, 'Pick a template').max(40),
})

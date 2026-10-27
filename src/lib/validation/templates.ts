// lib/validation/templates.ts — shared by the editor and the template API routes.

import { z } from 'zod'

export const TEMPLATE_PAGE_SIZE = 20

const BODY_MAX = 500_000

export const templateInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(150, 'At most 150 characters'),
  subject: z.string().trim().min(1, 'Subject is required').max(300, 'At most 300 characters'),
  // Both bodies are required: every campaign email is multipart/alternative.
  htmlBody: z.string().refine((v) => v.trim().length > 0, 'The HTML body is required').pipe(z.string().max(BODY_MAX, 'Too long')),
  textBody: z
    .string()
    .refine((v) => v.trim().length > 0, 'The plain-text body is required (every email is sent with a text alternative)')
    .pipe(z.string().max(BODY_MAX, 'Too long')),
})
export type TemplateInput = z.infer<typeof templateInputSchema>

/** Saving an existing template also carries the version the editor loaded. */
export const templateUpdateSchema = templateInputSchema.extend({ version: z.number().int().min(1) })
export type TemplateUpdateInput = z.infer<typeof templateUpdateSchema>

/** Preview / test-send work on unsaved editor content, so bodies may be incomplete there. */
export const templatePreviewSchema = z.object({
  subject: z.string().max(1000),
  htmlBody: z.string().max(BODY_MAX),
  textBody: z.string().max(BODY_MAX),
  /** A real contact; null/absent = the built-in sample contact. */
  contactId: z.string().min(1).max(40).nullable().optional(),
})
export type TemplatePreviewInput = z.infer<typeof templatePreviewSchema>

export const templateListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
})

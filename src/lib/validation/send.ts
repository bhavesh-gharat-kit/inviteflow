// lib/validation/send.ts — the "Send a message" wizard's request shape.

import { z } from 'zod'

const text = (max: number) => z.string().max(max).default('')

export const quickDraftSchema = z.object({
  /** Present when the person went back to edit: update that draft instead of making another. */
  campaignId: z.string().min(1).max(40).nullable().optional(),
  listIds: z.array(z.string().min(1).max(40)).min(1, 'Choose who should get this message').max(50),
  subject: z.string().trim().min(1, 'Write a subject').max(300, 'Keep the subject under 300 characters'),
  designId: z.enum(['invitation', 'announcement', 'letter']),
  content: z.object({
    headline: text(200),
    body: z.string().max(20_000).default(''),
    buttonText: text(60),
    buttonUrl: text(1000),
    imageUrl: text(1000),
    signOff: text(500),
    greet: z.boolean().default(true),
  }),
  /** null = send as soon as it is confirmed. */
  scheduledAt: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.coerce.date().nullable()
  ).optional().default(null),
})

export type QuickDraftInput = z.output<typeof quickDraftSchema>

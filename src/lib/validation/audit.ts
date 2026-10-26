// lib/validation/audit.ts — /audit-logs?action=&userId=&from=&to=&page=

import { z } from 'zod'

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .catch(undefined)

export const auditListQuerySchema = z.object({
  action: z.string().trim().max(100).optional().catch(undefined),
  userId: z.string().trim().max(50).optional().catch(undefined),
  from: day, // inclusive, YYYY-MM-DD
  to: day, // inclusive, YYYY-MM-DD
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
})
export type AuditListQuery = z.infer<typeof auditListQuerySchema>

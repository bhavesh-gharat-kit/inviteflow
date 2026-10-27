// lib/validation/reports.ts — the only two inputs the reports screen takes.

import { z } from 'zod'

/** Windows offered in the UI. Anything else is clamped to the default. */
export const REPORT_RANGES = [7, 30, 90, 365] as const
export const DEFAULT_RANGE_DAYS = 30

export const REPORT_RANGE_LABELS: Record<number, string> = {
  7: 'Last 7 days',
  30: 'Last 30 days',
  90: 'Last 90 days',
  365: 'Last 12 months',
}

export const reportQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .min(1)
    .max(730)
    .catch(DEFAULT_RANGE_DAYS)
    .default(DEFAULT_RANGE_DAYS),
})

export type ReportQuery = z.infer<typeof reportQuerySchema>

/** Which sheet / file an export asks for. */
export const REPORT_EXPORT_SECTIONS = ['campaigns', 'daily', 'bounces', 'events', 'sendtimes'] as const
export type ReportExportSection = (typeof REPORT_EXPORT_SECTIONS)[number]

export const REPORT_EXPORT_LABELS: Record<ReportExportSection, string> = {
  campaigns: 'Campaign comparison',
  daily: 'Sends over time',
  bounces: 'Bounces',
  events: 'Event responses',
  sendtimes: 'Send times',
}

export const reportExportQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(730).catch(DEFAULT_RANGE_DAYS).default(DEFAULT_RANGE_DAYS),
  format: z.enum(['csv', 'xlsx']).catch('xlsx').default('xlsx'),
  /** CSV can only hold one table, so it needs to be told which. Ignored for xlsx. */
  section: z.enum(REPORT_EXPORT_SECTIONS).catch('campaigns').default('campaigns'),
})

export type ReportExportQuery = z.infer<typeof reportExportQuerySchema>

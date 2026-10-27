import { requirePermission } from '@/lib/rbac'
import { writeAudit } from '@/lib/audit'
import { reportCsv, reportWorkbook } from '@/lib/reports/export'
import { reportExportQuerySchema } from '@/lib/validation/reports'

// A 12-month report aggregates in SQL rather than row by row, so it is quick —
// but it is still several GROUP BYs, and a cold MariaDB on a small VPS is slow.
export const maxDuration = 120

/**
 * GET /api/reports/export?days=30&format=xlsx
 * GET /api/reports/export?days=30&format=csv&section=campaigns
 *
 * Behind `campaigns.read`, which is the same permission the screen itself
 * needs — a VIEWER can export what a VIEWER can see, and nothing more. Every
 * export is audited: a report carries campaign names, event names and bounce
 * diagnostics out of the system.
 */
export async function GET(req: Request) {
  const guard = await requirePermission('campaigns.read')
  if (!guard.ok) return guard.response

  const query = reportExportQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))

  await writeAudit({
    action: 'reports.export',
    userId: guard.user.id,
    entity: 'Campaign',
    meta: { days: query.days, format: query.format, ...(query.format === 'csv' ? { section: query.section } : {}) },
    req,
  })

  if (query.format === 'csv') {
    const { body, filename } = await reportCsv(query.days, query.section)
    return new Response(body, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  }

  const { body, filename } = await reportWorkbook(query.days)
  return new Response(new Uint8Array(body), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}

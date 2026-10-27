// GET /api/events/[id]/responses/export — the responses dashboard as .xlsx.
//
// VIEWERs may export (responses.read): the permission matrix in docs/PLAN.md
// §6.1 gives them "read + export" on events and RSVP.

import { requirePermission } from '@/lib/rbac'
import { responsesWorkbook } from '@/lib/events/export'
import { handleUserError } from '@/lib/api'
import { responseQuerySchema } from '@/lib/validation/events'

export const maxDuration = 300

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('responses.read')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    const query = responseQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
    const { stream, filename } = await responsesWorkbook(id, query)
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        // The filename is derived from the event name, which is user-supplied,
        // so it is quoted and stripped of anything but word characters first
        // (exportFilename) — a quote or CR in a header is a response-splitting bug.
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (err) {
    return handleUserError(err)
  }
}

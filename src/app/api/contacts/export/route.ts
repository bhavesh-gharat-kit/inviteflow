import { requirePermission } from '@/lib/rbac'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { contactsCsvStream } from '@/lib/contacts/export'
import { contactFilterSchema } from '@/lib/validation/contacts'

export const maxDuration = 300

/** CSV of the contacts matching the same filters as the /contacts table (or one list: ?list=<id>). */
export async function GET(req: Request) {
  const guard = await requirePermission('contacts.read')
  if (!guard.ok) return guard.response

  const filter = contactFilterSchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  const list = filter.list ? await prisma.contactList.findUnique({ where: { id: filter.list }, select: { name: true } }) : null

  const { stream } = await contactsCsvStream(filter)
  const slug = (list?.name ?? 'contacts').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'contacts'
  const day = new Date().toISOString().slice(0, 10)

  // Audited when the stream is requested; the row count is not known until it has been read.
  await writeAudit({ action: 'contacts.export', userId: guard.user.id, entity: list ? 'ContactList' : 'Contact', entityId: filter.list, meta: { filter }, req })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${slug}-${day}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}

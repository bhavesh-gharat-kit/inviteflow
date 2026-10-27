import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { createContact, listContacts } from '@/lib/contacts/service'
import { handleUserError, parseBody } from '@/lib/api'
import { contactInputSchema, contactListQuerySchema } from '@/lib/validation/contacts'

export async function GET(req: Request) {
  const guard = await requirePermission('contacts.read')
  if (!guard.ok) return guard.response

  const query = contactListQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  return NextResponse.json(await listContacts(query))
}

export async function POST(req: Request) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, contactInputSchema)
  if (!body.ok) return body.response

  try {
    return NextResponse.json({ contact: await createContact(guard.user.id, body.data, req) }, { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { createList, listLists } from '@/lib/contacts/lists'
import { handleUserError, parseBody } from '@/lib/api'
import { listInputSchema } from '@/lib/validation/lists'

export async function GET() {
  const guard = await requirePermission('contacts.read')
  if (!guard.ok) return guard.response
  return NextResponse.json({ lists: await listLists() })
}

export async function POST(req: Request) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, listInputSchema)
  if (!body.ok) return body.response

  try {
    return NextResponse.json({ list: await createList(guard.user.id, body.data, req) }, { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}

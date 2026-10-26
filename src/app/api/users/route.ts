import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { createUser, listUsers } from '@/lib/users'
import { handleUserError, parseBody } from '@/lib/api'
import { createUserSchema, userListQuerySchema } from '@/lib/validation/users'

export async function GET(req: Request) {
  const guard = await requirePermission('users.manage')
  if (!guard.ok) return guard.response

  const query = userListQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  return NextResponse.json(await listUsers(query))
}

export async function POST(req: Request) {
  const guard = await requirePermission('users.manage')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, createUserSchema)
  if (!body.ok) return body.response

  try {
    const result = await createUser(guard.user.id, body.data, req)
    return NextResponse.json(result, { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { createTemplate, listTemplates } from '@/lib/templates/service'
import { handleUserError, parseBody } from '@/lib/api'
import { templateInputSchema, templateListQuerySchema } from '@/lib/validation/templates'

export async function GET(req: Request) {
  const guard = await requirePermission('templates.read')
  if (!guard.ok) return guard.response
  const query = templateListQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  return NextResponse.json(await listTemplates(query))
}

export async function POST(req: Request) {
  const guard = await requirePermission('templates.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, templateInputSchema)
  if (!body.ok) return body.response

  try {
    return NextResponse.json({ template: await createTemplate(guard.user.id, body.data, req) }, { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}

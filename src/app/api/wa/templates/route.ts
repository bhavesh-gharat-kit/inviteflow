import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { createWaTemplate, listWaTemplates } from '@/lib/whatsapp/templates'
import { handleUserError, parseBody } from '@/lib/api'
import { waTemplateInputSchema, waTemplateListQuerySchema } from '@/lib/validation/whatsapp'

export async function GET(req: Request) {
  const guard = await requirePermission('whatsapp.read')
  if (!guard.ok) return guard.response
  const query = waTemplateListQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  return NextResponse.json(await listWaTemplates(query))
}

export async function POST(req: Request) {
  const guard = await requirePermission('whatsapp.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, waTemplateInputSchema)
  if (!body.ok) return body.response

  try {
    return NextResponse.json({ template: await createWaTemplate(guard.user.id, body.data, req) }, { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { previewTemplate } from '@/lib/templates/service'
import { handleUserError, parseBody } from '@/lib/api'
import { templatePreviewSchema } from '@/lib/validation/templates'

/** Renders UNSAVED editor content against a chosen contact. Writes nothing. */
export async function POST(req: Request) {
  const guard = await requirePermission('templates.read')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, templatePreviewSchema)
  if (!body.ok) return body.response

  try {
    return NextResponse.json(await previewTemplate(body.data))
  } catch (err) {
    return handleUserError(err)
  }
}

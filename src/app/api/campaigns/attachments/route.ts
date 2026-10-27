// POST /api/campaigns/attachments — store a file for a campaign being created.
//
// The file is uploaded as soon as it is chosen, before the campaign exists, so
// the row starts unlinked and is claimed when the campaign is saved. That keeps
// the create form a single step instead of "save a draft, then attach".

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { storeAttachment } from '@/lib/sending/attachments'
import { handleUserError } from '@/lib/api'

export const maxDuration = 120

export async function POST(req: Request) {
  const guard = await requirePermission('campaigns.write')
  if (!guard.ok) return guard.response

  try {
    const form = await req.formData().catch(() => null)
    const file = form?.get('file')
    if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a file to attach.' }, { status: 400 })
    return NextResponse.json({ attachment: await storeAttachment(guard.user.id, file) }, { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}

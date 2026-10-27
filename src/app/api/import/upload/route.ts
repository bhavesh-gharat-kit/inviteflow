import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { createImportFromUpload } from '@/lib/contacts/upload'
import { handleUserError } from '@/lib/api'

export const maxDuration = 120

export async function POST(req: Request) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  try {
    const form = await req.formData().catch(() => null)
    const file = form?.get('file')
    if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a CSV or XLSX file to upload.' }, { status: 400 })
    return NextResponse.json(await createImportFromUpload(guard.user.id, file, req), { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}

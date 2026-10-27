// POST /api/events/banner — store an event's banner image.
//
// Same shape as the campaign-attachment upload: the file is stored as soon as
// it is chosen and the form carries its URL, so creating an event stays one
// step. uploadImage() enforces FILE_RULES (JPEG/PNG/WEBP, 5 MB) and re-encodes
// through sharp, which also strips EXIF.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { uploadImage } from '@/utils/upload'
import { FILE_RULES } from '@/utils/upload'

export const maxDuration = 60

export async function POST(req: Request) {
  const guard = await requirePermission('events.write')
  if (!guard.ok) return guard.response

  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose an image.' }, { status: 400 })
  if (file.size === 0) return NextResponse.json({ error: 'That file is empty.' }, { status: 400 })
  // Checked before buffering: a route handler has no body-size ceiling of its own.
  if (file.size > FILE_RULES.limits.image) {
    return NextResponse.json(
      { error: `That image is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${FILE_RULES.limits.image / 1024 / 1024} MB.` },
      { status: 400 }
    )
  }

  try {
    const stored = await uploadImage(
      {
        originalFilename: file.name,
        mimetype: file.type || 'application/octet-stream',
        size: file.size,
        buffer: Buffer.from(await file.arrayBuffer()),
      },
      'event'
    )
    return NextResponse.json({ url: stored.url, path: stored.absolutePath, size: stored.size }, { status: 201 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Upload failed' }, { status: 400 })
  }
}

import { NextResponse } from 'next/server'
import { WaOptOutReason } from '@prisma/client'
import { requirePermission } from '@/lib/rbac'
import { handleUserError, parseBody } from '@/lib/api'
import { UserError } from '@/lib/users'
import { addOptOut, listOptOuts, normaliseForOptOut } from '@/lib/whatsapp/optout'
import { WA_OPT_OUT_PAGE_SIZE, waOptOutInputSchema, waOptOutListQuerySchema } from '@/lib/validation/whatsapp'

export async function GET(req: Request) {
  const guard = await requirePermission('whatsapp.read')
  if (!guard.ok) return guard.response
  const query = waOptOutListQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  return NextResponse.json(await listOptOuts(query, WA_OPT_OUT_PAGE_SIZE))
}

export async function POST(req: Request) {
  const guard = await requirePermission('whatsapp.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, waOptOutInputSchema)
  if (!body.ok) return body.response

  try {
    // Normalised before storing, so the list is keyed the same way the sender
    // reads it — otherwise a number added by hand as "98765 43210" would never
    // match the "+919876543210" a campaign is about to send to.
    const phone = await normaliseForOptOut(body.data.phone)
    if (!phone) {
      throw new UserError(
        400,
        `"${body.data.phone}" could not be read as a phone number. Include the country code, or set a default under Settings → WhatsApp.`
      )
    }

    const { created } = await addOptOut({
      phone,
      reason: body.data.reason as WaOptOutReason,
      note: body.data.note,
      actorId: guard.user.id,
    })
    return NextResponse.json({ ok: true, phone, created }, { status: created ? 201 : 200 })
  } catch (err) {
    return handleUserError(err)
  }
}

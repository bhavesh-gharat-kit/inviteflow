// POST /api/settings/test-whatsapp — prove the credentials, two ways.
//
//   { check: true }                  read the sending number's own record
//   { phone, templateId }            send one real template message
//
// The check sends nothing and costs nothing, so it is the first thing to try:
// it proves the token, the phone number ID and the API version all work
// together, and it returns the number's quality rating and messaging tier —
// the two figures that decide what a campaign can actually do.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requirePermission } from '@/lib/rbac'
import { handleUserError, parseBody } from '@/lib/api'
import { describeWaError, getPhoneNumberInfo, getWaConfig, WaNotConfiguredError } from '@/lib/whatsapp/client'
import { sendWaTestMessage } from '@/lib/whatsapp/service'
import { waTestSendSchema } from '@/lib/validation/whatsapp'

const bodySchema = z.union([z.object({ check: z.literal(true) }), waTestSendSchema])

export async function POST(req: Request) {
  // Settings-level, like the SMTP test: this reads and uses credentials.
  const guard = await requirePermission('settings.manage')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, bodySchema)
  if (!body.ok) return body.response

  try {
    if ('check' in body.data) {
      const info = await getPhoneNumberInfo(await getWaConfig())
      return NextResponse.json({ ok: true, ...info })
    }
    return NextResponse.json({ ok: true, ...(await sendWaTestMessage(guard.user.id, body.data.phone, body.data.templateId, req)) })
  } catch (err) {
    if (err instanceof WaNotConfiguredError) return NextResponse.json({ error: err.message }, { status: 400 })
    // A refusal from Meta is the user's to act on, and its own wording is far
    // more useful than anything this layer could invent.
    const message = describeWaError(err)
    if (message.includes('WhatsApp API') || message.includes('code ')) {
      return NextResponse.json({ error: message }, { status: 502 })
    }
    return handleUserError(err)
  }
}

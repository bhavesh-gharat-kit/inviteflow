// POST /api/send/[id]/test — "Send me a test": the draft, rendered for a sample
// contact, mailed to the SIGNED-IN user's own address. Takes no recipient, so it
// cannot be used to mail anybody else.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { getCampaign } from '@/lib/campaigns/service'
import { previewTemplate } from '@/lib/templates/service'
import { describeMailError, sendMail } from '@/lib/sending/smtp'
import { writeAudit } from '@/lib/audit'
import { handleUserError } from '@/lib/api'
import { UserError } from '@/lib/users'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    const campaign = await getCampaign(id)
    if (!campaign) throw new UserError(404, 'That message no longer exists.')

    const to = guard.user.email
    try {
      const rendered = await previewTemplate({
        subject: campaign.template.subject,
        htmlBody: campaign.template.htmlBody,
        textBody: campaign.template.textBody,
      })
      await sendMail({ to, subject: `[TEST] ${rendered.subject}`, html: rendered.html, text: rendered.text })
      await writeAudit({ action: 'campaign.test_send', userId: guard.user.id, entity: 'Campaign', entityId: id, meta: { to, ok: true }, req })
      return NextResponse.json({ ok: true, to })
    } catch (err) {
      if (err instanceof UserError) throw err
      const error = describeMailError(err)
      await writeAudit({ action: 'campaign.test_send', userId: guard.user.id, entity: 'Campaign', entityId: id, meta: { to, ok: false, error }, req })
      return NextResponse.json({ ok: false, error }, { status: 502 })
    }
  } catch (err) {
    return handleUserError(err)
  }
}

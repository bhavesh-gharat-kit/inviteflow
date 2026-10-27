import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { describeMailError, sendMail } from '@/lib/sending/smtp'
import { previewTemplate } from '@/lib/templates/service'
import { UserError } from '@/lib/users'
import { writeAudit } from '@/lib/audit'
import { handleUserError, parseBody } from '@/lib/api'
import { templatePreviewSchema } from '@/lib/validation/templates'

/**
 * "Send test to me": renders the editor's content against the chosen contact
 * and mails it to the SIGNED-IN user's own address — the endpoint takes no
 * recipient, so it cannot be used to mail anyone else. Subject is prefixed
 * "[TEST]". Uses the saved SMTP settings.
 */
export async function POST(req: Request) {
  const guard = await requirePermission('templates.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, templatePreviewSchema)
  if (!body.ok) return body.response
  if (!body.data.htmlBody.trim() || !body.data.textBody.trim() || !body.data.subject.trim()) {
    return NextResponse.json({ error: 'Fill in the subject, HTML body and plain-text body before sending a test.' }, { status: 400 })
  }

  const to = guard.user.email
  try {
    const rendered = await previewTemplate(body.data)
    await sendMail({ to, subject: `[TEST] ${rendered.subject}`, html: rendered.html, text: rendered.text })
    await writeAudit({ action: 'template.test_send', userId: guard.user.id, meta: { to, ok: true, contactId: body.data.contactId ?? null }, req })
    return NextResponse.json({ ok: true, to, warnings: rendered.warnings })
  } catch (err) {
    if (err instanceof UserError) return handleUserError(err)
    const error = describeMailError(err)
    await writeAudit({ action: 'template.test_send', userId: guard.user.id, meta: { to, ok: false, error }, req })
    return NextResponse.json({ ok: false, error }, { status: 502 })
  }
}

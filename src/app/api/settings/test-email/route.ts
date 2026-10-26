import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { describeMailError, sendMail } from '@/lib/sending/smtp'
import { testEmail } from '@/lib/sending/system-emails'
import { writeAudit } from '@/lib/audit'

/**
 * Sends a test email to the signed-in admin's own address — never to an
 * address supplied by the caller, so this cannot be used to mail strangers.
 * Uses the SAVED settings: save first, then test.
 */
export async function POST(req: Request) {
  const guard = await requirePermission('settings.manage')
  if (!guard.ok) return guard.response

  const to = guard.user.email
  try {
    await sendMail(await testEmail({ to }))
    await writeAudit({ action: 'settings.test_email', userId: guard.user.id, meta: { to, ok: true }, req })
    return NextResponse.json({ ok: true, to })
  } catch (err) {
    const error = describeMailError(err)
    await writeAudit({ action: 'settings.test_email', userId: guard.user.id, meta: { to, ok: false, error }, req })
    return NextResponse.json({ ok: false, error }, { status: 502 })
  }
}

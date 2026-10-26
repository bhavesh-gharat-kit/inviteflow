import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { SETTING_SPECS, getAllSettingsRaw, getSettingsView, updateSettings, type SettingKey, type SettingSpec } from '@/lib/settings'
import { writeAudit } from '@/lib/audit'
import { parseBody } from '@/lib/api'
import { buildSettingsSchema } from '@/lib/validation/settings'

const settingsSchema = buildSettingsSchema(SETTING_SPECS)

export async function GET() {
  const guard = await requirePermission('settings.manage')
  if (!guard.ok) return guard.response

  // Secrets are masked inside getSettingsView — they never appear in this body.
  return NextResponse.json({ groups: await getSettingsView() })
}

export async function PUT(req: Request) {
  const guard = await requirePermission('settings.manage')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, settingsSchema)
  if (!body.ok) return body.response

  const before = await getAllSettingsRaw()
  const entries: Partial<Record<SettingKey, string>> = {}
  const changed: { key: string; from?: string; to?: string; secret?: true }[] = []

  for (const [key, value] of Object.entries(body.data) as [SettingKey, string][]) {
    const secret = Boolean((SETTING_SPECS[key] as SettingSpec).secret)
    // A blank secret means "untouched" (the form never has its value), so it
    // is never written. Everything else is only written when it really changed.
    if (secret && value === '') continue
    if (!secret && value === before[key]) continue
    entries[key] = value
    changed.push(secret ? { key, secret: true } : { key, from: before[key], to: value })
  }

  if (changed.length === 0) return NextResponse.json({ ok: true, changed: [] })

  await updateSettings(entries, guard.user.id)
  await writeAudit({
    action: 'settings.update',
    userId: guard.user.id,
    entity: 'Setting',
    meta: { changed },
    req,
  })

  return NextResponse.json({ ok: true, changed: changed.map((c) => c.key) })
}

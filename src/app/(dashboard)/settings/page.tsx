import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { can, getSessionUser } from '@/lib/rbac'
import { getSettingsView } from '@/lib/settings'
import { SettingsForm } from '@/components/settings/SettingsForm'

// Session-derived: nothing to prerender (see the dashboard page).
export const instant = false

export const metadata: Metadata = { title: 'Settings — InviteFlow' }

export default async function SettingsPage() {
  const me = await getSessionUser()
  if (!me || !can(me.role, 'settings.manage')) redirect('/forbidden')

  // Secret values are masked inside getSettingsView, so nothing sensitive is
  // serialised into this page's RSC payload.
  const groups = await getSettingsView()

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Settings</h1>
        <p className="mt-1 text-sm text-slate-600">
          Values saved here override the server&apos;s environment variables and apply immediately, with no restart.
        </p>
      </div>
      <SettingsForm groups={groups} />
    </div>
  )
}

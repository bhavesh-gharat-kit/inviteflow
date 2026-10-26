import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { KeyRound } from 'lucide-react'
import { getSessionUser } from '@/lib/rbac'
import { ChangePasswordForm } from '@/components/auth/ChangePasswordForm'

// Everything on this route is derived from the signed-in session, so there is
// nothing to prerender. `instant = false` opts it out of Next 16's
// cacheComponents prerender pass rather than wrapping the whole page in a
// Suspense boundary that would only ever show a skeleton.
export const instant = false

export const metadata: Metadata = { title: 'Change password — InviteFlow' }

export default async function ChangePasswordPage() {
  const user = await getSessionUser()
  if (!user) redirect('/login')

  const forced = user.forcePasswordChange

  return (
    <>
      <div className="mb-8 text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600">
          <KeyRound className="h-5 w-5 text-white" />
        </div>
        <h1 className="text-xl font-semibold text-slate-900">
          {forced ? 'Set your password' : 'Change password'}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          {forced
            ? 'Your account was created with a temporary password. Choose a new one to continue.'
            : 'Enter your current password, then the new one.'}
        </p>
      </div>
      <ChangePasswordForm forced={forced} />
    </>
  )
}

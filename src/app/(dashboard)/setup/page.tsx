import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { getSetting } from '@/lib/settings'
import { getSmtpConfig } from '@/lib/sending/smtp'
import { getSetupStatus } from '@/lib/setup'
import { SetupForm } from '@/components/setup/SetupForm'

export const instant = false

export const metadata: Metadata = { title: 'Connect email — InviteFlow' }

export default async function SetupPage() {
  const me = await getSessionUser()
  if (!can(me?.role, 'settings.manage')) redirect('/forbidden')

  const [smtp, status, hasPassword] = await Promise.all([
    getSmtpConfig(),
    getSetupStatus(),
    getSetting('smtpPassword').then((p) => p.length > 0),
  ])

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <Link href="/dashboard" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          Home
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">Connect your email</h1>
        <p className="mt-1 text-sm text-slate-600">
          Four boxes, then we send you a test email so you know it works. You only do this once.
        </p>
      </div>
      <SetupForm
        adminEmail={me?.email ?? ''}
        initial={{
          fromName: smtp.fromName,
          fromEmail: smtp.fromEmail,
          host: smtp.host,
          port: String(smtp.port),
          secure: smtp.secure,
          user: smtp.user,
          hasPassword,
        }}
        connected={status.emailConnected}
        practice={status.testMode}
      />
    </div>
  )
}

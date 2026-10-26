import type { Metadata } from 'next'
import { AlertTriangle, CheckCircle2, HardDrive, Mail, ShieldCheck, Users } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/settings'
import { getSessionUser } from '@/lib/rbac'

// Everything on this route is derived from the signed-in session, so there is
// nothing to prerender. `instant = false` opts it out of Next 16's
// cacheComponents prerender pass rather than wrapping the whole page in a
// Suspense boundary that would only ever show a skeleton.
export const instant = false

export const metadata: Metadata = { title: 'Dashboard — InviteFlow' }

function StatusTile({
  icon: Icon,
  label,
  value,
  tone = 'neutral',
  note,
}: {
  icon: React.ElementType
  label: string
  value: string
  tone?: 'neutral' | 'good' | 'warn'
  note?: string
}) {
  const toneClasses = {
    neutral: 'text-slate-500',
    good: 'text-green-600',
    warn: 'text-amber-600',
  }[tone]

  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 text-xs font-medium tracking-wide text-slate-500 uppercase">
        <Icon className={`h-4 w-4 ${toneClasses}`} />
        {label}
      </div>
      <p className="mt-2 text-lg font-semibold text-slate-900">{value}</p>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
    </div>
  )
}

export default async function DashboardPage() {
  const user = await getSessionUser()

  const [userCount, smtpHost, smtpPassword, testMode, testEmails, maxPerHour, maxPerDay] = await Promise.all([
    prisma.user.count(),
    getSetting('smtpHost'),
    getSetting('smtpPassword'),
    getSetting('sendTestMode'),
    getSetting('sendTestEmails'),
    getSetting('sendMaxPerHour'),
    getSetting('sendMaxPerDay'),
  ])

  const storageProvider = process.env.STORAGE_PROVIDER ?? 'local'
  const smtpReady = Boolean(smtpHost && smtpPassword)

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Welcome back, {user?.name.split(' ')[0]}</h1>
        <p className="mt-1 text-sm text-slate-600">
          Phase 0 is in place: accounts, roles, settings and storage. Sending comes in phase 4.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatusTile icon={Users} label="Users" value={String(userCount)} note="Accounts with access" />
        <StatusTile
          icon={Mail}
          label="SMTP"
          value={smtpReady ? 'Configured' : 'Not configured'}
          tone={smtpReady ? 'good' : 'warn'}
          note={smtpHost || 'Add host + password in Settings'}
        />
        <StatusTile
          icon={ShieldCheck}
          label="Test mode"
          value={testMode ? 'On' : 'Off'}
          tone={testMode ? 'good' : 'warn'}
          note={testMode ? `Only to ${testEmails.length} test address(es)` : 'Campaigns reach the real audience'}
        />
        <StatusTile icon={HardDrive} label="Storage" value={storageProvider} note="STORAGE_PROVIDER" />
      </div>

      <div className="card p-5">
        <h2 className="text-sm font-semibold text-slate-900">Send limits</h2>
        <p className="mt-1 text-sm text-slate-600">
          Currently capped at <strong>{maxPerHour}/hour</strong> and <strong>{maxPerDay}/day</strong>. These are
          deliberately conservative placeholders — confirm the real caps with the mail host before raising them, since
          exceeding a provider limit can get the account throttled mid-campaign.
        </p>
      </div>

      {!smtpReady && (
        <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div className="text-sm text-amber-900">
            <p className="font-medium">SMTP is not fully configured</p>
            <p className="mt-1">
              The password is intentionally blank in <code className="font-mono text-xs">.env</code>. Nothing can be
              sent until it is set — which is fine until phase 4.
            </p>
          </div>
        </div>
      )}

      <div className="card p-5">
        <h2 className="text-sm font-semibold text-slate-900">Built so far</h2>
        <ul className="mt-3 space-y-2 text-sm text-slate-700">
          {[
            'Email + password sign-in, with lockout after repeated failures',
            'Admin / Manager / Viewer roles, enforced in middleware and in every API route',
            'Forced password change for admin-created accounts',
            'Settings layer: database values override env, editable without a redeploy',
            'Pluggable file storage (local / S3 / mediahost)',
            'Audit log of sign-ins and password changes',
          ].map((item) => (
            <li key={item} className="flex gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
              {item}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

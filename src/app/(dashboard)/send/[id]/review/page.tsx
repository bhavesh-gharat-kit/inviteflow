import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { AlertTriangle, ArrowLeft, Ban, FlaskConical } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { buildPreview, type LaunchBlocker } from '@/lib/campaigns/service'
import { getSetupStatus } from '@/lib/setup'
import { UserError } from '@/lib/users'
import { StepHeader } from '@/components/send/StepHeader'
import { ReviewActions } from '@/components/send/ReviewActions'

export const instant = false
// Resolving a large audience is a few seconds of scanning.
export const maxDuration = 300

export const metadata: Metadata = { title: 'Review and send — InviteFlow' }

/** What each reason for leaving somebody out means, in words nobody has to look up. */
const LEFT_OUT: { key: 'suppressed' | 'noEmail' | 'invalidEmail' | 'archived'; text: (n: number) => string }[] = [
  { key: 'suppressed', text: (n) => `${n.toLocaleString('en-IN')} unsubscribed earlier, or their address bounced` },
  { key: 'noEmail', text: (n) => `${n.toLocaleString('en-IN')} have no email address` },
  { key: 'invalidEmail', text: (n) => `${n.toLocaleString('en-IN')} have an email address that does not look right` },
  { key: 'archived', text: (n) => `${n.toLocaleString('en-IN')} were archived` },
]

function plainBlocker(b: LaunchBlocker, isAdmin: boolean): { text: string; action?: { href: string; label: string } } {
  switch (b.code) {
    case 'smtp':
    case 'no-from-address':
      return {
        text: 'Email is not connected yet, so this cannot be sent.',
        action: isAdmin ? { href: '/setup', label: 'Connect email' } : undefined,
      }
    case 'no-recipients':
      return { text: 'Nobody in the groups you chose can receive this — they are all unsubscribed or missing an email address.', action: { href: '/send', label: 'Choose different people' } }
    case 'no-lists':
      return { text: 'No group of people is chosen.', action: { href: '/send', label: 'Choose people' } }
    case 'test-mode-no-addresses':
      return { text: 'Test mode is on but no test address is set, so there is nowhere to send to.', action: isAdmin ? { href: '/setup', label: 'Fix this' } : undefined }
    default:
      return { text: b.message }
  }
}

export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getSessionUser()
  if (!can(me?.role, 'campaigns.write')) redirect('/forbidden')
  const { id } = await params

  let preview
  try {
    preview = await buildPreview(id)
  } catch (err) {
    if (err instanceof UserError && err.status === 404) notFound()
    throw err
  }
  // A message that has already gone out has a progress page, not a review.
  if (preview.campaign.status !== 'DRAFT') redirect(`/campaigns/${id}`)

  const status = await getSetupStatus()
  const isAdmin = can(me?.role, 'settings.manage')
  const { audience, sample, testMode, blockers, droppedTotal } = preview
  // The schedule-in-past blocker is about a time chosen on THIS screen, which the
  // actions below validate themselves — it cannot be raised before it is chosen.
  // Several technical blockers can say the same thing in plain words (no mail host,
  // no From address) — show each sentence once.
  const seen = new Set<string>()
  const shown = blockers
    .filter((b) => b.code !== 'schedule-in-past')
    .map((b) => plainBlocker(b, isAdmin))
    .filter((b) => !seen.has(b.text) && seen.add(b.text))

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/send" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
            <ArrowLeft className="h-4 w-4" />
            Back and edit
          </Link>
          <h1 className="mt-1 text-xl font-semibold text-slate-900">Review and send</h1>
        </div>
        <StepHeader current={3} />
      </div>

      {shown.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <div className="flex gap-3">
            <Ban className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
            <div className="space-y-2 text-sm text-red-900">
              <p className="font-medium">This cannot be sent yet</p>
              <ul className="space-y-1.5">
                {shown.map((b, i) => (
                  <li key={i}>
                    {b.text}{' '}
                    {b.action && <Link href={b.action.href} className="font-medium underline">{b.action.label}</Link>}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* With no practice address set, the blocker above already says so — a second box would only repeat it. */}
      {testMode.on && testMode.addresses.length > 0 && (
        <div className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <p>
            <strong>Practice mode is on.</strong> Nothing will reach your real list — every email goes only to{' '}
            {testMode.addresses.join(', ') || 'the test address'}.{' '}
            {isAdmin ? <>When you are ready to send for real, <Link href="/setup" className="underline">switch practice mode off</Link>.</> : 'An admin turns this off when it is time to send for real.'}
          </p>
        </div>
      )}

      <div className="card p-5 sm:p-6">
        <p className="text-sm text-slate-600">This message will go to</p>
        <p className="mt-1 text-4xl font-semibold text-slate-900">{audience.eligible.toLocaleString('en-IN')} <span className="text-xl font-normal text-slate-600">{audience.eligible === 1 ? 'person' : 'people'}</span></p>

        {droppedTotal > 0 && (
          <div className="mt-4 border-t border-slate-100 pt-3 text-sm text-slate-600">
            <p className="font-medium text-slate-800">{droppedTotal.toLocaleString('en-IN')} left out automatically</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {LEFT_OUT.filter((d) => audience.dropped[d.key] > 0).map((d) => <li key={d.key}>{d.text(audience.dropped[d.key])}</li>)}
            </ul>
            <p className="mt-1.5 text-xs text-slate-500">This protects your sender reputation — mailing people who opted out is the quickest way to land in spam.</p>
          </div>
        )}

        <dl className="mt-4 grid gap-x-6 gap-y-1 border-t border-slate-100 pt-3 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-slate-500">From</dt>
          <dd className="text-slate-900">{status.sender || <span className="text-amber-700">not set up yet</span>}</dd>
          <dt className="text-slate-500">Subject</dt>
          <dd className="text-slate-900">{sample?.subject ?? preview.campaign.template.subject}</dd>
        </dl>
      </div>

      {sample ? (
        <div>
          <p className="mb-2 text-xs font-medium tracking-wide text-slate-500 uppercase">What one person will receive</p>
          <iframe title="Email preview" sandbox="" srcDoc={sample.html} className="h-[28rem] w-full rounded-xl border border-slate-200 bg-white" />
          <p className="mt-1.5 text-xs text-slate-500">Shown with a real person&rsquo;s details from your list; everyone gets their own.</p>
        </div>
      ) : (
        <div className="flex gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
          <AlertTriangle className="h-5 w-5 shrink-0 text-slate-400" />
          There is nobody to show an example for.
        </div>
      )}

      <ReviewActions
        campaignId={id}
        eligible={audience.eligible}
        blocked={blockers.some((b) => b.code !== 'schedule-in-past')}
        practice={testMode.on}
        canSend={can(me?.role, 'campaigns.send')}
      />
    </div>
  )
}

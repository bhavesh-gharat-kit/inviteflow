import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AlertTriangle, ArrowLeft, Ban, CheckCircle2, Clock, MessageSquare, Users } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { buildWaPreview } from '@/lib/whatsapp/service'
import { WA_DROP_LABELS } from '@/lib/whatsapp/audience'
import { UserError } from '@/lib/users'
import { WaLaunchPanel } from '@/components/whatsapp/WaLaunchPanel'

export const instant = false

// Resolving the audience and counting blank-parameter risk is a few seconds of
// scanning on a large list.
export const maxDuration = 300

export const metadata: Metadata = { title: 'Review before sending — InviteFlow' }

/**
 * The mandatory preview. There is no route from a draft to a WhatsApp send that
 * does not pass through this screen, and every number on it is produced by the
 * same pass that will create the queue rows (lib/whatsapp/audience.ts).
 */
export default async function WaCampaignPreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getSessionUser()
  const { id } = await params

  let preview
  try {
    preview = await buildWaPreview(id)
  } catch (err) {
    if (err instanceof UserError && err.status === 404) notFound()
    throw err
  }

  const { campaign, audience, droppedTotal, sample, throttle, estimate, testMode, blockers, warnings } = preview

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <Link href={`/whatsapp/${id}`} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          {campaign.name}
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">Review before sending</h1>
        <p className="mt-1 text-sm text-slate-600">
          Nothing has been queued yet. These numbers come from the same pass that will create the queue rows.
        </p>
      </div>

      {blockers.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <div className="flex gap-3">
            <Ban className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
            <div className="text-sm text-red-900">
              <p className="font-medium">This campaign cannot be sent yet</p>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {blockers.map((b) => <li key={b.code}>{b.message}</li>)}
              </ul>
            </div>
          </div>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <div className="flex gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div className="text-sm text-amber-900">
              <p className="font-medium">Worth reading before you send</p>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {warnings.map((w, i) => <li key={i}>{w.message}</li>)}
              </ul>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <div className="card p-5 md:col-span-2">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-slate-400" />
            <h2 className="text-sm font-semibold text-slate-900">Audience</h2>
          </div>
          <p className="mt-3 text-3xl font-semibold text-slate-900">{audience.eligible.toLocaleString('en-IN')}</p>
          <p className="text-sm text-slate-600">
            messages would be queued, from {audience.totalInLists.toLocaleString('en-IN')} contacts across{' '}
            {campaign.lists.length} list{campaign.lists.length === 1 ? '' : 's'}
          </p>

          {droppedTotal > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">
                {droppedTotal.toLocaleString('en-IN')} not included
              </p>
              <dl className="mt-2 space-y-2">
                {WA_DROP_LABELS.filter((d) => audience.dropped[d.key] > 0).map((d) => (
                  <div key={d.key}>
                    <dt className="flex justify-between text-sm">
                      <span className="text-slate-700">{d.label}</span>
                      <span className="font-medium text-slate-900">{audience.dropped[d.key].toLocaleString('en-IN')}</span>
                    </dt>
                    <dd className="text-xs text-slate-500">{d.help}</dd>
                    {audience.examples
                      .filter((e) => e.reason === d.key)
                      .slice(0, 3)
                      .map((e, i) => (
                        <dd key={i} className="font-mono text-xs text-slate-400">{e.detail}</dd>
                      ))}
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>

        <div className="card space-y-3 p-5">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-400" />
            <h2 className="text-sm font-semibold text-slate-900">Throttle</h2>
          </div>
          <dl className="space-y-1.5 text-sm">
            <Row label="Delay">{throttle.delayMs.toLocaleString('en-IN')} ms</Row>
            <Row label="Per hour">{fmtCap(throttle.maxPerHour)}</Row>
            <Row label="Per day">{fmtCap(throttle.maxPerDay)}</Row>
            <Row label="Quiet hours">
              {throttle.quietHours ? `${throttle.quietHours.start}:00–${throttle.quietHours.end}:00` : 'off'}
            </Row>
            <Row label="Finishes">
              {estimate.finishesAt
                ? estimate.finishesAt.toLocaleString('en-IN')
                : estimate.truncated
                  ? 'over 90 days away'
                  : 'never at this throttle'}
            </Row>
          </dl>
          <p className="text-xs text-slate-500">
            The daily cap must stay under this number&rsquo;s messaging tier at Meta. Going over does not queue — Meta
            rejects the sends.
          </p>
        </div>
      </div>

      <div className="card p-5">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-slate-400" />
          <h2 className="text-sm font-semibold text-slate-900">What one recipient will see</h2>
        </div>

        {sample ? (
          <>
            <p className="mt-2 text-xs text-slate-500">
              To <span className="font-mono">{sample.to}</span> · template{' '}
              <span className="font-mono">{campaign.template.name}</span> ({campaign.template.language})
            </p>

            {/* A WhatsApp bubble, roughly: the point is that the copy is read in
                the shape it will actually arrive in, not as a form. */}
            <div className="mt-3 max-w-md rounded-lg rounded-tl-none bg-[#d9fdd3] p-3 text-sm text-slate-900 shadow-xs">
              {campaign.template.headerFormat !== 'NONE' && campaign.template.headerFormat !== 'TEXT' && (
                <div className="mb-2 rounded bg-black/5 px-2 py-6 text-center text-xs text-slate-600">
                  {campaign.template.headerFormat.toLowerCase()} header
                  {campaign.headerMediaUrl ? '' : ' — no URL set'}
                </div>
              )}
              {sample.header && <p className="mb-1 font-semibold">{sample.header}</p>}
              <p className="whitespace-pre-wrap">{sample.body}</p>
              {sample.footer && <p className="mt-2 text-xs text-slate-500">{sample.footer}</p>}
            </div>

            {sample.params.body.length > 0 && (
              <dl className="mt-3 space-y-1 text-xs">
                {sample.params.body.map((p, i) => (
                  <div key={i} className="flex gap-2">
                    <dt className="font-mono text-slate-500">{`{{${i + 1}}}`}</dt>
                    <dd className="text-slate-700">
                      {p.value === '' ? <span className="text-red-600">blank — this message would be rejected</span> : p.value}
                      <span className="text-slate-400"> ← {p.expression}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        ) : (
          <p className="mt-3 text-sm text-slate-500">
            No eligible recipient to render a sample for.
          </p>
        )}
      </div>

      <div className="card p-5">
        {blockers.length === 0 && (
          <div className="mb-3 flex items-center gap-2 text-sm text-green-700">
            <CheckCircle2 className="h-4 w-4" />
            Ready to send
          </div>
        )}
        <WaLaunchPanel
          campaignId={id}
          eligible={audience.eligible}
          scheduledAt={campaign.scheduledAt?.toISOString() ?? null}
          isFuture={preview.scheduledInFuture}
          testMode={testMode}
          canSend={can(me?.role, 'whatsapp.send')}
          blocked={blockers.length > 0}
        />
      </div>
    </div>
  )
}

function fmtCap(value: number): string {
  return Number.isFinite(value) ? value.toLocaleString('en-IN') : 'no cap'
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right text-slate-800">{children}</dd>
    </div>
  )
}

import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AlertTriangle, ArrowLeft, Ban, CheckCircle2, Clock, Paperclip, Users } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { buildPreview } from '@/lib/campaigns/service'
import { DROP_LABELS } from '@/lib/sending/audience'
import { UserError } from '@/lib/users'
import { LaunchPanel } from '@/components/campaigns/LaunchPanel'

export const instant = false

// Resolving a 21k-contact audience is a few seconds of scanning on the dev box.
export const maxDuration = 300

export const metadata: Metadata = { title: 'Review before sending — InviteFlow' }

/**
 * The mandatory preview. This screen is the successor to the Python pipeline's
 * dry-run-by-default: there is no route from a draft to a send that does not
 * pass through it, and every number on it is produced by the same code that
 * enqueues the rows (lib/sending/audience.ts).
 */
export default async function CampaignPreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getSessionUser()
  const { id } = await params

  let preview
  try {
    preview = await buildPreview(id)
  } catch (err) {
    if (err instanceof UserError && err.status === 404) notFound()
    throw err
  }

  const { campaign, audience, droppedTotal, sample, throttle, estimate, testMode, blockers, warnings } = preview

  const finishesAt = estimate.finishesAt

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <Link href={`/campaigns/${id}`} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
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
              <p className="font-medium">Worth reading before you confirm</p>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {warnings.map((w, i) => <li key={i}>{w.message}</li>)}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* ── The recipient count, and everything that was dropped ───────────── */}
      <div className="card p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-xs font-medium tracking-wide text-slate-500 uppercase">
              <Users className="h-4 w-4" />
              Final recipient count
            </p>
            <p className="mt-1 text-3xl font-semibold text-slate-900">{audience.eligible.toLocaleString('en-IN')}</p>
            <p className="mt-1 text-sm text-slate-600">
              from {audience.totalInLists.toLocaleString('en-IN')} contacts across{' '}
              {campaign.lists.length} list{campaign.lists.length === 1 ? '' : 's'}
              {droppedTotal > 0 && <> — {droppedTotal.toLocaleString('en-IN')} dropped</>}
            </p>
          </div>
          <div className="text-right">
            <p className="flex items-center justify-end gap-2 text-xs font-medium tracking-wide text-slate-500 uppercase">
              <Clock className="h-4 w-4" />
              Estimated completion
            </p>
            <p className="mt-1 text-base font-semibold text-slate-900">
              {audience.eligible === 0
                ? '—'
                : finishesAt
                  ? finishesAt.toLocaleString('en-IN')
                  : estimate.truncated
                    ? 'over 90 days at this throttle'
                    : 'never at this throttle'}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {estimate.ratePerHour.toLocaleString('en-IN')}/hour at {throttle.delayMs.toLocaleString('en-IN')} ms delay
              {throttle.quietHours && <>, no sending {throttle.quietHours.start}:00–{throttle.quietHours.end}:00</>}
            </p>
          </div>
        </div>

        <div className="mt-5 border-t border-slate-100 pt-4">
          <table className="w-full text-left text-sm">
            <tbody className="divide-y divide-slate-100">
              {DROP_LABELS.map((d) => {
                const n = audience.dropped[d.key]
                const examples = audience.examples.filter((e) => e.reason === d.key)
                return (
                  <tr key={d.key} className={n === 0 ? 'text-slate-400' : ''}>
                    <td className="py-2 pr-3 font-medium whitespace-nowrap">{d.label}</td>
                    <td className="w-16 py-2 pr-3 text-right font-mono tabular-nums">{n.toLocaleString('en-IN')}</td>
                    <td className="py-2 text-xs">
                      {d.help}
                      {examples.length > 0 && (
                        <span className="block text-slate-500">
                          e.g. {examples.map((e) => e.detail).join(', ')}
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
              <tr className="font-medium text-slate-900">
                <td className="py-2 pr-3">Will be sent</td>
                <td className="py-2 pr-3 text-right font-mono tabular-nums">{audience.eligible.toLocaleString('en-IN')}</td>
                <td className="py-2 text-xs font-normal text-slate-600">
                  Suppression is checked again immediately before each individual send, so an unsubscribe during the
                  campaign is still honoured.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Settings this send will use ────────────────────────────────────── */}
      <div className="card grid gap-4 p-5 sm:grid-cols-2">
        <dl className="space-y-1.5 text-sm">
          <Row label="Template">{campaign.template.name}</Row>
          <Row label="From">
            {campaign.fromName || '(SMTP default)'} &lt;{campaign.fromEmail || '(SMTP default)'}&gt;
          </Row>
          <Row label="Reply-To">{campaign.replyTo || '(SMTP default)'}</Row>
          <Row label="Lists">{campaign.lists.map((l) => l.list.name).join(', ') || '—'}</Row>
        </dl>
        <dl className="space-y-1.5 text-sm">
          <Row label="When">
            {campaign.scheduledAt ? campaign.scheduledAt.toLocaleString('en-IN') : 'As soon as it is confirmed'}
          </Row>
          <Row label="Throttle">
            {throttle.delayMs.toLocaleString('en-IN')} ms apart, reconnect every {throttle.batchSize}
          </Row>
          <Row label="Caps">
            {Number.isFinite(throttle.maxPerHour) ? throttle.maxPerHour.toLocaleString('en-IN') : '∞'}/hour ·{' '}
            {Number.isFinite(throttle.maxPerDay) ? throttle.maxPerDay.toLocaleString('en-IN') : '∞'}/day ·{' '}
            {Number.isFinite(throttle.perDomainPerMinute) ? throttle.perDomainPerMinute : '∞'}/min per domain
          </Row>
          <Row label="Test mode">
            {testMode.on ? (
              <span className="font-medium text-amber-700">ON → {testMode.addresses.join(', ')}</span>
            ) : (
              <span className="text-slate-800">off — real recipients</span>
            )}
          </Row>
        </dl>
        {campaign.attachments.length > 0 && (
          <div className="sm:col-span-2 border-t border-slate-100 pt-3">
            <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">
              Attached to every email
            </p>
            <ul className="mt-1.5 space-y-1 text-sm">
              {campaign.attachments.map((a) => (
                <li key={a.id} className="flex items-center gap-2 text-slate-700">
                  <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                  {a.name}
                  <span className="text-xs text-slate-500">
                    {a.size < 1024 * 1024 ? `${Math.round(a.size / 1024)} KB` : `${(a.size / 1024 / 1024).toFixed(1)} MB`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* ── One fully rendered sample, exactly as the dispatcher renders it ── */}
      <div className="card overflow-hidden">
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Sample, rendered for a real recipient</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Rendered in send mode — the same call the dispatcher makes, so placeholders that only exist in the editor
            preview are not hiding anything here.
          </p>
        </div>
        {sample ? (
          <div className="divide-y divide-slate-100">
            <dl className="space-y-1 px-5 py-3 text-sm">
              <Row label="To">{sample.to}</Row>
              <Row label="Subject">
                <span className="font-medium text-slate-900">{sample.subject}</span>
              </Row>
            </dl>
            <div className="px-5 py-3">
              <p className="mb-2 text-xs font-medium tracking-wide text-slate-500 uppercase">HTML part</p>
              {/* An empty sandbox: no scripts, even if a template deliberately used {{{raw}}}. */}
              <iframe
                title="Rendered HTML sample"
                sandbox=""
                srcDoc={sample.html}
                className="h-96 w-full rounded-lg border border-slate-200 bg-white"
              />
            </div>
            <div className="px-5 py-3">
              <p className="mb-2 text-xs font-medium tracking-wide text-slate-500 uppercase">Plain-text part</p>
              <pre className="max-h-64 overflow-auto rounded-lg bg-slate-50 p-3 text-xs whitespace-pre-wrap text-slate-700">
                {sample.text}
              </pre>
            </div>
          </div>
        ) : (
          <p className="px-5 py-8 text-center text-sm text-slate-500">
            No eligible recipient to render a sample against.
          </p>
        )}
      </div>

      {/* ── The gate ───────────────────────────────────────────────────────── */}
      <div className="card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="text-sm text-slate-600">
          {blockers.length === 0 ? (
            <p className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-green-600" />
              Ready. You will be asked to type the recipient count to confirm.
            </p>
          ) : (
            <p>Resolve the problems above, then come back to this screen.</p>
          )}
        </div>
        <LaunchPanel
          campaignId={id}
          eligible={audience.eligible}
          scheduledAt={campaign.scheduledAt?.toISOString() ?? null}
          isFuture={preview.scheduledInFuture}
          testMode={testMode}
          canSend={can(me?.role, 'campaigns.send')}
          blocked={blockers.length > 0}
        />
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="shrink-0 text-slate-500">{label}</dt>
      <dd className="min-w-0 truncate text-right text-slate-800">{children}</dd>
    </div>
  )
}

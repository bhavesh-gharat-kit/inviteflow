'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { AlertTriangle, Ban, Check, CheckCheck, Loader2, Pause, Play } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { StatusBadge } from '@/components/campaigns/StatusBadge'
import { api } from '@/lib/client-api'
import type { CampaignStatusValue } from '@/lib/validation/campaigns'

interface Counts {
  PENDING: number
  CLAIMED: number
  SENT: number
  DELIVERED: number
  READ: number
  FAILED: number
  SKIPPED: number
}

interface Progress {
  id: string
  status: CampaignStatusValue
  isTestMode: boolean
  totalRecipients: number
  counts: Counts
  remaining: number
  retryQueued: number
  sentLastMinute: number
  ratePerMinute: number
  deliveredPct: number
  readPct: number
  estimate: { finishesAt: string | null; ratePerHour: number; truncated: boolean }
  counters: { scope: string; bucket: string; count: number }[]
  budget: { allowed: number; blockedBy?: string; sentThisHour: number; sentToday: number; retryAt: string | null }
  failures: { id: number; phone: string; error: string | null; errorCode: number | null; attempts: number; status: string }[]
  startedAt: string | null
  completedAt: string | null
  scheduledAt: string | null
  pausedAt: string | null
}

const POLL_MS = 3_000
const LIVE: CampaignStatusValue[] = ['SENDING', 'SCHEDULED', 'PAUSED']

/**
 * The live view.
 *
 * It keeps polling for a while AFTER the campaign is complete, which the email
 * version does not need to do: delivery and read receipts arrive over the
 * webhook seconds to hours after the queue is empty, so a screen that stopped
 * at "completed" would show 0% delivered on a campaign that had in fact
 * reached everybody.
 */
export function WaCampaignLive({ initial, canSend }: { initial: Progress; canSend: boolean }) {
  const router = useRouter()
  const [progress, setProgress] = useState(initial)
  const [busy, setBusy] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const lastStatus = useRef(initial.status)

  const poll = useCallback(async () => {
    try {
      const res = await fetch(`/api/wa/campaigns/${initial.id}/progress`, { cache: 'no-store' })
      if (!res.ok) return
      const next = (await res.json()) as Progress
      setProgress(next)
      if (next.status !== lastStatus.current) {
        lastStatus.current = next.status
        router.refresh()
      }
    } catch {
      // A dropped poll is not worth a toast; the next tick retries.
    }
  }, [initial.id, router])

  useEffect(() => {
    const live = LIVE.includes(progress.status)
    // Receipts are still landing for a completed campaign: keep watching, more
    // slowly, until every handed-over message has been accounted for.
    const awaitingReceipts =
      progress.status === 'COMPLETED' &&
      progress.counts.SENT > 0 &&
      progress.counts.SENT > progress.counts.DELIVERED + progress.counts.READ

    if (!live && !awaitingReceipts) return
    const timer = setInterval(poll, live ? POLL_MS : POLL_MS * 5)
    return () => clearInterval(timer)
  }, [progress.status, progress.counts.SENT, progress.counts.DELIVERED, progress.counts.READ, poll])

  async function act(action: 'pause' | 'resume' | 'cancel') {
    setBusy(action)
    try {
      await api(`/api/wa/campaigns/${initial.id}/actions`, 'POST', { action })
      toast.success(action === 'pause' ? 'Paused — nothing more will be claimed' : action === 'resume' ? 'Resumed' : 'Cancelled')
      await poll()
      router.refresh()
    } finally {
      setBusy(null)
    }
  }

  const { counts } = progress
  const handedOver = counts.SENT + counts.DELIVERED + counts.READ
  const done = handedOver + counts.FAILED + counts.SKIPPED
  const queued = done + progress.remaining
  const pct = queued === 0 ? 0 : Math.round((done / queued) * 100)
  const finishesAt = progress.estimate.finishesAt ? new Date(progress.estimate.finishesAt) : null

  return (
    <div className="space-y-5">
      <div className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <StatusBadge status={progress.status} />
            {progress.isTestMode && (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">test mode</span>
            )}
            {counts.CLAIMED > 0 && <span className="text-xs text-slate-500">{counts.CLAIMED} in flight</span>}
          </div>
          {canSend && (
            <div className="flex gap-2">
              {progress.status === 'SENDING' && (
                <button type="button" disabled={busy !== null} className="btn-secondary" onClick={() => act('pause')}>
                  {busy === 'pause' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pause className="h-4 w-4" />}
                  Pause
                </button>
              )}
              {progress.status === 'PAUSED' && (
                <button type="button" disabled={busy !== null} className="btn-primary" onClick={() => act('resume')}>
                  {busy === 'resume' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  Resume
                </button>
              )}
              {LIVE.includes(progress.status) && (
                <button type="button" disabled={busy !== null} className="btn-danger" onClick={() => setCancelling(true)}>
                  <Ban className="h-4 w-4" />
                  Cancel
                </button>
              )}
            </div>
          )}
        </div>

        <div className="mt-4">
          <div className="h-2 overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full rounded-full transition-all ${progress.status === 'PAUSED' ? 'bg-amber-500' : 'bg-green-600'}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="mt-2 text-sm text-slate-600">
            {done.toLocaleString('en-IN')} of {queued.toLocaleString('en-IN')} processed ({pct}%)
          </p>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-6">
          <Stat label="Accepted" value={handedOver} tone="good" note="Meta took it" />
          <Stat label="Delivered" value={counts.DELIVERED + counts.READ} note={`${progress.deliveredPct}% of accepted`} />
          <Stat label="Read" value={counts.READ} note={`${progress.readPct}% of accepted`} />
          <Stat label="Failed" value={counts.FAILED} tone={counts.FAILED > 0 ? 'bad' : 'neutral'} />
          <Stat label="Skipped" value={counts.SKIPPED} />
          <Stat label="Remaining" value={progress.remaining} note={`${progress.ratePerMinute}/min`} />
        </dl>

        <p className="mt-3 text-xs text-slate-500">
          <Check className="mr-1 inline h-3 w-3" /> Delivered means the handset acknowledged the message.{' '}
          <CheckCheck className="mr-1 inline h-3 w-3" /> Read only appears when the recipient has read receipts switched
          on, so it is a floor, never a total. Both arrive over the webhook and keep climbing after the queue is empty.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="card p-5">
          <h2 className="text-sm font-semibold text-slate-900">Throughput</h2>
          <dl className="mt-3 space-y-2 text-sm">
            <Row label="Estimated completion">
              {progress.remaining === 0
                ? '—'
                : finishesAt
                  ? finishesAt.toLocaleString('en-IN')
                  : progress.estimate.truncated
                    ? 'more than 90 days at this throttle'
                    : 'never at this throttle'}
            </Row>
            <Row label="Best possible rate">{progress.estimate.ratePerHour.toLocaleString('en-IN')} / hour</Row>
            <Row label="Sent this hour">
              {progress.budget.sentThisHour.toLocaleString('en-IN')}
              {progress.budget.allowed >= 0 && (
                <span className="text-slate-500"> · {progress.budget.allowed.toLocaleString('en-IN')} left in the budget</span>
              )}
            </Row>
            <Row label="Sent today">{progress.budget.sentToday.toLocaleString('en-IN')}</Row>
            {progress.retryQueued > 0 && (
              <Row label="Waiting on a retry">{progress.retryQueued.toLocaleString('en-IN')} (backoff after a temporary failure)</Row>
            )}
          </dl>
          {progress.budget.blockedBy && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Held by <strong>{progress.budget.blockedBy.replace('-', ' ')}</strong>
              {progress.budget.retryAt && <> until {new Date(progress.budget.retryAt).toLocaleString('en-IN')}</>}. The
              queue resumes on its own — nothing is lost.
            </p>
          )}
          {progress.counters.length > 0 && (
            <div className="mt-3 border-t border-slate-100 pt-3">
              <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Rate-limit ledger</p>
              <ul className="mt-1.5 space-y-0.5 font-mono text-xs text-slate-600">
                {progress.counters.map((c) => (
                  <li key={`${c.scope}:${c.bucket}`}>
                    {c.scope} {c.bucket} = {c.count}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="card p-5">
          <h2 className="text-sm font-semibold text-slate-900">
            Failures and skips
            {progress.failures.length > 0 && <span className="ml-1 font-normal text-slate-500">(most recent)</span>}
          </h2>
          {progress.failures.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">Nothing failed or was skipped.</p>
          ) : (
            <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto">
              {progress.failures.map((f) => (
                <li key={f.id} className="flex gap-2 border-b border-slate-100 pb-2 text-xs last:border-0">
                  <AlertTriangle className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${f.status === 'FAILED' ? 'text-red-500' : 'text-slate-400'}`} />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-800">{f.phone}</p>
                    <p className="text-slate-600">
                      {f.error ?? 'no reason recorded'}
                      {f.errorCode !== null && <span className="text-slate-400"> · Meta code {f.errorCode}</span>}
                      {f.attempts > 0 && <span className="text-slate-400"> · {f.attempts} attempt{f.attempts === 1 ? '' : 's'}</span>}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        title="Cancel this campaign"
        confirmLabel="Cancel the campaign"
        danger
        onConfirm={() => act('cancel')}
      >
        <p>
          The {progress.remaining.toLocaleString('en-IN')} message{progress.remaining === 1 ? '' : 's'} still queued will
          be abandoned. The {handedOver.toLocaleString('en-IN')} already sent cannot be recalled — they are on people&rsquo;s
          phones.
        </p>
        <p>Cancelling cannot be undone — use <strong>Pause</strong> if you only want to stop for now.</p>
      </ConfirmDialog>
    </div>
  )
}

function Stat({
  label,
  value,
  tone = 'neutral',
  note,
}: {
  label: string
  value: number | string
  tone?: 'neutral' | 'good' | 'bad'
  note?: string
}) {
  const colour = tone === 'good' ? 'text-green-700' : tone === 'bad' ? 'text-red-700' : 'text-slate-900'
  return (
    <div>
      <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</dt>
      <dd className={`mt-0.5 text-lg font-semibold ${colour}`}>
        {typeof value === 'number' ? value.toLocaleString('en-IN') : value}
      </dd>
      {note && <p className="text-xs text-slate-500">{note}</p>}
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right text-slate-800">{children}</dd>
    </div>
  )
}

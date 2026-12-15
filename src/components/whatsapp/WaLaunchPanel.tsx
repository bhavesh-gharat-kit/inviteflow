'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { AlertTriangle, Loader2, Send } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { api } from '@/lib/client-api'

interface Props {
  campaignId: string
  eligible: number
  scheduledAt: string | null
  isFuture: boolean
  testMode: { on: boolean; numbers: string[] }
  canSend: boolean
  blocked: boolean
}

/**
 * The confirmation gate, same shape as the email one and for the same reason:
 * the recipient count has to be typed in full, so a 10,913-message send cannot
 * be started by muscle memory on a 200-message dialog.
 *
 * The wording differs in one way that matters. Email costs nothing per message
 * and an unsubscribe is a link; a WhatsApp marketing message is billed and
 * lands on somebody's phone, so the dialog says that plainly.
 */
export function WaLaunchPanel({ campaignId, eligible, scheduledAt, isFuture, testMode, canSend, blocked }: Props) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)

  const expected = String(eligible)
  const matches = typed.trim() === expected
  const scheduled = scheduledAt ? new Date(scheduledAt) : null

  async function launch() {
    setBusy(true)
    try {
      const res = await api<{ status: string; enqueued: number }>(
        `/api/wa/campaigns/${campaignId}/launch`,
        'POST',
        { confirmCount: eligible },
        { quiet: true }
      )
      toast.success(
        res.status === 'SCHEDULED'
          ? `Scheduled — ${res.enqueued.toLocaleString('en-IN')} messages queued`
          : `Sending — ${res.enqueued.toLocaleString('en-IN')} messages queued`
      )
      setOpen(false)
      router.push(`/whatsapp/${campaignId}`)
    } catch (err) {
      // A count mismatch arrives here: the server's message names the new number.
      toast.error(err instanceof Error ? err.message : 'Could not launch the campaign')
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  if (!canSend) {
    return (
      <p className="text-sm text-slate-500">
        You have read-only access to WhatsApp — a manager or admin has to launch this one.
      </p>
    )
  }

  return (
    <>
      <button type="button" disabled={blocked} className="btn-primary" onClick={() => { setTyped(''); setOpen(true) }}>
        <Send className="h-4 w-4" />
        {isFuture ? 'Schedule this campaign' : `Send to ${eligible.toLocaleString('en-IN')} recipients`}
      </button>
      {blocked && <p className="mt-2 text-xs text-red-600">Fix the problems above before sending.</p>}

      <Modal open={open} onClose={() => setOpen(false)} title={isFuture ? 'Confirm schedule' : 'Confirm WhatsApp send'}>
        <div className="space-y-4">
          <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div className="text-sm text-amber-900">
              {testMode.on ? (
                <p>
                  <strong>Test mode is on.</strong> All {eligible.toLocaleString('en-IN')} messages go to{' '}
                  {testMode.numbers[0] ?? '(no test number set)'}. The real audience is not touched.
                </p>
              ) : (
                <p>
                  <strong>This sends {eligible.toLocaleString('en-IN')} real WhatsApp messages</strong>
                  {isFuture && scheduled ? `, starting ${scheduled.toLocaleString('en-IN')}` : ''}. Each one is billed
                  by Meta and arrives on somebody&rsquo;s phone. It cannot be un-sent — only paused part-way — and
                  recipients who did not expect it will block the number.
                </p>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="wa-confirm-count" className="field-label">
              Type <strong className="font-mono text-slate-900">{expected}</strong> to confirm the recipient count
            </label>
            <input
              id="wa-confirm-count"
              autoFocus
              autoComplete="off"
              inputMode="numeric"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matches && !busy) void launch()
              }}
              className="field-input font-mono"
              placeholder={expected}
            />
            <p className="mt-1.5 text-xs text-slate-500">
              The number is re-checked on the server. If anyone replied STOP since this page loaded, the send is refused
              and you will see the new count.
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" disabled={!matches || busy} className="btn-primary" onClick={launch}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {isFuture ? 'Schedule' : 'Send now'}
            </button>
          </div>
        </div>
      </Modal>
    </>
  )
}

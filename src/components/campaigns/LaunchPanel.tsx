'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { AlertTriangle, Loader2, Send } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { api } from '@/lib/client-api'

interface Props {
  campaignId: string
  /** The recipient count the server resolved for this preview. */
  eligible: number
  scheduledAt: string | null
  /** Resolved on the server: reading the clock during render is not pure. */
  isFuture: boolean
  testMode: { on: boolean; addresses: string[] }
  canSend: boolean
  blocked: boolean
}

/**
 * The confirmation gate. The recipient COUNT has to be typed in full — the
 * successor to the Python pipeline's `Type "SEND" to proceed`, and deliberately
 * harder than it was: typing the number means having read it, so a 10,913-
 * recipient send cannot be started by muscle memory on a 200-recipient dialog.
 *
 * The same number is re-checked on the server against a freshly resolved
 * audience, so leaving this tab open while the audience changes does not get a
 * stale count approved.
 */
export function LaunchPanel({ campaignId, eligible, scheduledAt, isFuture, testMode, canSend, blocked }: Props) {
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
        `/api/campaigns/${campaignId}/launch`,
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
      router.push(`/campaigns/${campaignId}`)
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
        You have read-only access to campaigns — a manager or admin has to launch this one.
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

      <Modal open={open} onClose={() => setOpen(false)} title={isFuture ? 'Confirm schedule' : 'Confirm send'}>
        <div className="space-y-4">
          <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div className="text-sm text-amber-900">
              {testMode.on ? (
                <p>
                  <strong>Test mode is on.</strong> All {eligible.toLocaleString('en-IN')} emails go to{' '}
                  {testMode.addresses.join(', ')}. The real audience is not touched.
                </p>
              ) : (
                <p>
                  <strong>This sends real email</strong> to {eligible.toLocaleString('en-IN')} recipients
                  {isFuture && scheduled ? `, starting ${scheduled.toLocaleString('en-IN')}` : ''}. It cannot be
                  un-sent — only paused part-way.
                </p>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="confirm-count" className="field-label">
              Type <strong className="font-mono text-slate-900">{expected}</strong> to confirm the recipient count
            </label>
            <input
              id="confirm-count"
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
              The number is re-checked on the server. If anyone unsubscribed since this page loaded, the send is
              refused and you will see the new count.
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

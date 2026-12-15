'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Loader2, MailCheck, Send } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'

interface Props {
  campaignId: string
  eligible: number
  blocked: boolean
  /** Practice (test) mode: nothing reaches the real audience. */
  practice: boolean
  canSend: boolean
}

/**
 * The last step: choose when, optionally send yourself a test, and send.
 *
 * The person no longer types the recipient count to confirm. The confirmation is a
 * plain dialog that says who this goes to and that it cannot be taken back — and
 * the number shown is still sent to the server, which re-counts and refuses if it
 * has changed (somebody unsubscribing while this page was open).
 */
export function ReviewActions({ campaignId, eligible, blocked, practice, canSend }: Props) {
  const router = useRouter()
  const [when, setWhen] = useState<'now' | 'later'>('now')
  const [at, setAt] = useState('')
  const [testing, setTesting] = useState(false)
  const [confirming, setConfirming] = useState(false)

  const people = `${eligible.toLocaleString('en-IN')} ${eligible === 1 ? 'person' : 'people'}`

  async function sendTest() {
    setTesting(true)
    try {
      const res = await fetch(`/api/send/${campaignId}/test`, { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; to?: string; error?: string }
      if (res.ok && data.ok) toast.success(`A test email is on its way to ${data.to}. Check your inbox.`)
      else toast.error(data.error ?? 'The test email could not be sent.')
    } finally {
      setTesting(false)
    }
  }

  /** Returns an error message, or null when the chosen time is usable. */
  function whenProblem(): string | null {
    if (when === 'now') return null
    if (at === '') return 'Pick the date and time to send.'
    if (new Date(at).getTime() <= Date.now()) return 'That time has already passed — pick a time in the future.'
    return null
  }

  async function send() {
    const scheduledAt = when === 'later' ? new Date(at).toISOString() : null
    await api(`/api/send/${campaignId}/send`, 'POST', { confirmCount: eligible, scheduledAt })
    sessionStorage.removeItem('inviteflow.send-wizard.v1')
    toast.success(when === 'later' ? 'Scheduled — it will go out at the time you chose.' : practice ? 'Practice run started.' : 'On its way!')
    router.push(`/campaigns/${campaignId}`)
  }

  if (!canSend) {
    return (
      <p className="text-sm text-slate-600">
        You can write and review messages, but a manager or admin has to press Send.
      </p>
    )
  }

  return (
    <div className="card space-y-5 p-5 sm:p-6">
      <fieldset>
        <legend className="field-label">When should it go out?</legend>
        <div className="mt-1 flex flex-wrap items-center gap-x-6 gap-y-2">
          <label className="flex items-center gap-2 text-sm text-slate-800">
            <input type="radio" name="when" checked={when === 'now'} onChange={() => setWhen('now')} /> Right away
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-800">
            <input type="radio" name="when" checked={when === 'later'} onChange={() => setWhen('later')} /> Later
          </label>
          {when === 'later' && (
            <input type="datetime-local" aria-label="Date and time to send" className="field-input w-auto" value={at} onChange={(e) => setAt(e.target.value)} />
          )}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary" disabled={testing || blocked} onClick={sendTest}>
          {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <MailCheck className="h-4 w-4" />}
          Send me a test email
        </button>
        <button
          type="button"
          className="btn-primary ml-auto"
          disabled={blocked || eligible === 0}
          onClick={() => {
            const problem = whenProblem()
            if (problem) toast.error(problem)
            else setConfirming(true)
          }}
        >
          <Send className="h-4 w-4" />
          {practice ? 'Start practice run' : when === 'later' ? `Schedule for ${people}` : `Send to ${people}`}
        </button>
      </div>
      <p className="text-xs text-slate-500">Tip: send yourself a test first and read it on your phone.</p>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={when === 'later' ? 'Schedule this message?' : 'Send this message?'}
        confirmLabel={when === 'later' ? 'Yes, schedule it' : 'Yes, send it'}
        onConfirm={send}
      >
        {practice ? (
          <p>Practice mode is on, so this goes only to the test address — your real list is not touched.</p>
        ) : (
          <p>
            This will email <strong className="text-slate-900">{people}</strong>
            {when === 'later' && at ? <> on <strong className="text-slate-900">{new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</strong></> : ' right away'}.
          </p>
        )}
        <p className="text-slate-600">Once emails are out they cannot be taken back. You can pause a send that is still in progress.</p>
      </ConfirmDialog>
    </div>
  )
}

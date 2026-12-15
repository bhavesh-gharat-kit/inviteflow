'use client'

import { useState } from 'react'
import { Loader2, PlugZap, Send } from 'lucide-react'

interface CheckResult {
  ok: true
  id: string
  displayPhoneNumber: string | null
  verifiedName: string | null
  qualityRating: string | null
  messagingLimitTier: string | null
}

/**
 * Two controls, in the order they should be used.
 *
 * "Check connection" sends nothing: it reads the sending number's own record,
 * which proves the token, the phone number ID and the API version work
 * together, and brings back the two figures that decide what a campaign can
 * actually do — the quality rating and the messaging tier. It costs nothing, so
 * it is the thing to try first.
 *
 * "Send one message" is deliberately second, and deliberately needs a template
 * typed in: a WhatsApp test is a real, billed message to a real handset, which
 * is not true of the SMTP test above it.
 */
export function TestWhatsAppPanel() {
  const [busy, setBusy] = useState<'check' | 'send' | null>(null)
  const [info, setInfo] = useState<CheckResult | null>(null)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [phone, setPhone] = useState('')
  const [templateName, setTemplateName] = useState('')

  async function post(body: unknown, kind: 'check' | 'send') {
    setBusy(kind)
    setResult(null)
    if (kind === 'check') setInfo(null)
    try {
      const res = await fetch('/api/settings/test-whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
      if (!res.ok || data.ok !== true) {
        setResult({ ok: false, message: String(data.error ?? 'The request failed') })
        return
      }
      if (kind === 'check') {
        setInfo(data as unknown as CheckResult)
        setResult({ ok: true, message: 'Meta answered — the credentials work.' })
      } else {
        setResult({
          ok: true,
          message: `Sent. Meta accepted it as ${String(data.wamid ?? 'a message')} — delivery is a separate step, so watch the handset.`,
        })
      }
    } finally {
      setBusy(null)
    }
  }

  const quality = info?.qualityRating?.toUpperCase() ?? null

  return (
    <div className="space-y-4 border-t border-slate-100 bg-slate-50 px-5 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => post({ check: true }, 'check')} disabled={busy !== null} className="btn-secondary">
          {busy === 'check' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}
          Check connection
        </button>
        <p className="text-xs text-slate-500">
          Reads the sending number&rsquo;s record at Meta. Sends nothing, costs nothing — save any changes first.
        </p>
      </div>

      {info && (
        <dl className="grid gap-3 rounded-lg border border-slate-200 bg-white p-3 text-sm sm:grid-cols-4">
          <Field label="Number">{info.displayPhoneNumber ?? info.id}</Field>
          <Field label="Display name">{info.verifiedName ?? '—'}</Field>
          <Field label="Quality">
            <span className={quality === 'RED' ? 'text-red-600' : quality === 'YELLOW' ? 'text-amber-700' : 'text-green-700'}>
              {info.qualityRating?.toLowerCase() ?? 'unknown'}
            </span>
          </Field>
          <Field label="Messaging tier">{tierLabel(info.messagingLimitTier)}</Field>
        </dl>
      )}

      {info && (
        <p className="text-xs text-slate-500">
          The tier is Meta&rsquo;s ceiling on <em>unique recipients in a rolling 24 hours</em>, and it is enforced
          there, not here: set the daily cap below it or the overflow is simply rejected. A quality rating that falls to
          red gets the tier cut and, left alone, the number restricted — which is why opt-outs are honoured
          automatically and the throttle defaults are conservative.
        </p>
      )}

      <div className="border-t border-slate-200 pt-4">
        <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Send one real message</p>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <div className="min-w-44 flex-1">
            <label htmlFor="wa-test-phone" className="field-label">To</label>
            <input
              id="wa-test-phone"
              className="field-input"
              placeholder="+91 98765 43210"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="min-w-44 flex-1">
            <label htmlFor="wa-test-template" className="field-label">Approved template name</label>
            <input
              id="wa-test-template"
              className="field-input"
              placeholder="hello_world"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
            />
          </div>
          <button
            type="button"
            disabled={busy !== null || phone.trim() === '' || templateName.trim() === ''}
            onClick={() => post({ phone: phone.trim(), templateId: templateName.trim() }, 'send')}
            className="btn-secondary"
          >
            {busy === 'send' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Send
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          This is a real, billed WhatsApp message, so use your own number. Meta&rsquo;s <code className="rounded bg-white px-1">hello_world</code>{' '}
          template exists on every new account and takes no parameters, which makes it the easiest first test — sync
          the templates once so this app knows it. Any parameters the template does need are filled from its own
          fallbacks.
        </p>
      </div>

      {result && (
        <p role="status" className={`text-sm ${result.ok ? 'text-green-700' : 'text-red-600'}`}>
          {result.message}
        </p>
      )}
    </div>
  )
}

function tierLabel(tier: string | null): string {
  if (!tier) return 'unknown'
  const map: Record<string, string> = {
    TIER_50: '50 / day',
    TIER_250: '250 / day',
    TIER_1K: '1,000 / day',
    TIER_10K: '10,000 / day',
    TIER_100K: '100,000 / day',
    TIER_UNLIMITED: 'unlimited',
  }
  return map[tier.toUpperCase()] ?? tier.toLowerCase()
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</dt>
      <dd className="mt-0.5 text-slate-900">{children}</dd>
    </div>
  )
}

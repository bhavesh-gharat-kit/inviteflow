'use client'

import { useState } from 'react'
import Link from 'next/link'
import toast from 'react-hot-toast'
import { CheckCircle2, Loader2, Send, ShieldCheck } from 'lucide-react'
import { PasswordInput } from '@/components/ui/PasswordInput'
import { api } from '@/lib/client-api'

type Provider = 'gmail' | 'outlook' | 'other'

const PRESETS: Record<Exclude<Provider, 'other'>, { host: string; port: string; secure: boolean; help: React.ReactNode }> = {
  gmail: {
    host: 'smtp.gmail.com',
    port: '587',
    secure: false,
    help: (
      <>
        Gmail needs an <strong>App password</strong>, not your normal password. Create one at{' '}
        <a className="underline" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">myaccount.google.com/apppasswords</a>{' '}
        (2-step verification must be on).
      </>
    ),
  },
  outlook: {
    host: 'smtp.office365.com',
    port: '587',
    secure: false,
    help: <>Use your Microsoft 365 mailbox password, or an app password if your organisation requires one. Your admin may need to allow &ldquo;SMTP AUTH&rdquo; for this mailbox.</>,
  },
}

interface Props {
  adminEmail: string
  initial: { fromName: string; fromEmail: string; host: string; port: string; secure: boolean; user: string; hasPassword: boolean }
  connected: boolean
  practice: boolean
}

function detectProvider(host: string): Provider {
  if (host === PRESETS.gmail.host) return 'gmail'
  if (host === PRESETS.outlook.host) return 'outlook'
  return host === '' ? 'gmail' : 'other'
}

/**
 * First-time setup: sender, provider, password — then a real test email.
 *
 * The ~55 settings behind this stay available for admins, but nobody should have to
 * know what "SMTP secure" means to send an email. Provider presets fill in the host,
 * port and encryption; only "Other" shows them.
 */
export function SetupForm({ adminEmail, initial, connected, practice }: Props) {
  const [provider, setProvider] = useState<Provider>(detectProvider(initial.host))
  const [fromName, setFromName] = useState(initial.fromName)
  const [fromEmail, setFromEmail] = useState(initial.fromEmail)
  const [host, setHost] = useState(initial.host)
  const [port, setPort] = useState(initial.port)
  const [secure, setSecure] = useState(initial.secure)
  const [user, setUser] = useState(initial.user)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<'save' | 'mode' | null>(null)
  const [tested, setTested] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<'practice' | 'real' | null>(connected ? (practice ? 'practice' : 'real') : null)

  const preset = provider === 'other' ? null : PRESETS[provider]
  const effective = preset ? { host: preset.host, port: preset.port, secure: preset.secure } : { host: host.trim(), port, secure }
  // For Gmail/Outlook the login IS the address; only "Other" asks separately.
  const login = provider === 'other' && user.trim() !== '' ? user.trim() : fromEmail.trim()

  function problem(): string | null {
    if (fromName.trim() === '') return 'Enter the name people should see the emails coming from.'
    if (!/^\S+@\S+\.\S+$/.test(fromEmail.trim())) return 'Enter the email address the messages are sent from.'
    if (effective.host === '') return 'Enter your mail server address.'
    if (password === '' && !initial.hasPassword) return 'Enter the password for that mailbox.'
    return null
  }

  async function saveAndTest() {
    setError(null)
    setTested(null)
    const p = problem()
    if (p) {
      setError(p)
      return
    }
    setBusy('save')
    try {
      await api(
        '/api/settings',
        'PUT',
        {
          mailFromName: fromName.trim(),
          mailFromEmail: fromEmail.trim(),
          smtpHost: effective.host,
          smtpPort: effective.port,
          smtpSecure: String(effective.secure),
          smtpUser: login,
          // A blank password means "keep the saved one" — never overwrite it with nothing.
          ...(password !== '' ? { smtpPassword: password } : {}),
        },
        { quiet: true }
      )
      const res = await fetch('/api/settings/test-email', { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; to?: string; error?: string }
      if (res.ok && data.ok) {
        setTested(data.to ?? adminEmail)
        setPassword('')
      } else {
        setError(data.error ?? 'The test email could not be sent. Check the details and try again.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save those details.')
    } finally {
      setBusy(null)
    }
  }

  async function chooseMode(next: 'practice' | 'real') {
    setBusy('mode')
    try {
      await api('/api/settings', 'PUT', next === 'practice' ? { sendTestMode: 'true', sendTestEmails: adminEmail } : { sendTestMode: 'false' }, { quiet: true })
      setMode(next)
      toast.success(next === 'practice' ? 'Practice mode on — emails go only to you.' : 'Real sending is on.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change that.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      <div className="card space-y-4 p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-slate-900">1. Who are the emails from?</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="s-name" className="field-label">Sender name</label>
            <input id="s-name" className="field-input" value={fromName} onChange={(e) => setFromName(e.target.value)} placeholder="Acme Events" />
            <p className="mt-1 text-xs text-slate-500">What people see in their inbox.</p>
          </div>
          <div>
            <label htmlFor="s-email" className="field-label">Sender email address</label>
            <input id="s-email" type="email" className="field-input" value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} placeholder="hello@yourcompany.com" />
          </div>
        </div>

        <h2 className="pt-2 text-sm font-semibold text-slate-900">2. Where is that mailbox?</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="s-provider" className="field-label">Email provider</label>
            <select id="s-provider" className="field-input" value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
              <option value="gmail">Gmail / Google Workspace</option>
              <option value="outlook">Outlook / Microsoft 365</option>
              <option value="other">Something else</option>
            </select>
          </div>
          <div>
            <label htmlFor="s-pass" className="field-label">Mailbox password</label>
            <PasswordInput id="s-pass" className="field-input" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={initial.hasPassword ? 'Saved — leave blank to keep it' : ''} />
          </div>
        </div>
        {preset && <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">{preset.help}</p>}

        {provider === 'other' && (
          <div className="grid gap-4 rounded-lg bg-slate-50 p-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="s-host" className="field-label">Mail server address</label>
              <input id="s-host" className="field-input" value={host} onChange={(e) => setHost(e.target.value)} placeholder="mail.yourcompany.com" />
              <p className="mt-1 text-xs text-slate-500">Your email host&rsquo;s &ldquo;outgoing mail (SMTP) server&rdquo;. Their help page lists it.</p>
            </div>
            <div>
              <label htmlFor="s-port" className="field-label">Port</label>
              <input id="s-port" inputMode="numeric" className="field-input" value={port} onChange={(e) => setPort(e.target.value)} />
              <p className="mt-1 text-xs text-slate-500">Usually 587 (or 465 for SSL).</p>
            </div>
            <div>
              <label htmlFor="s-user" className="field-label">Username</label>
              <input id="s-user" className="field-input" value={user} onChange={(e) => setUser(e.target.value)} placeholder={fromEmail || 'same as the sender address'} />
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2">
              <input type="checkbox" className="rounded border-slate-300" checked={secure} onChange={(e) => setSecure(e.target.checked)} />
              My provider says to use SSL (port 465)
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button type="button" className="btn-primary" disabled={busy !== null} onClick={saveAndTest}>
            {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Save and send me a test email
          </button>
          <p className="text-xs text-slate-500">The test goes to {adminEmail}.</p>
        </div>
        {error && <p className="field-error text-sm" role="alert">{error}</p>}
      </div>

      {tested && (
        <div className="card flex items-start gap-3 border-green-200 bg-green-50 p-5">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-600" />
          <p className="text-sm text-green-900">
            <strong>Connected.</strong> A test email is on its way to {tested}. If it is not in your inbox in a minute or two, check the spam folder.
          </p>
        </div>
      )}

      {(tested || connected) && (
        <div className="card space-y-3 p-5 sm:p-6">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-indigo-600" /> 3. Practice first, or send for real?
          </h2>
          <p className="text-sm text-slate-600">
            In <strong>practice mode</strong> every message goes only to you, so you can try the whole thing without anyone else getting an email.
            Switch to real sending whenever you are ready — you can come back to this page any time.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy !== null || mode === 'practice'} className={mode === 'practice' ? 'btn-primary' : 'btn-secondary'} onClick={() => chooseMode('practice')}>
              {mode === 'practice' ? 'Practice mode is on' : 'Practice — send only to me'}
            </button>
            <button type="button" disabled={busy !== null || mode === 'real'} className={mode === 'real' ? 'btn-primary' : 'btn-secondary'} onClick={() => chooseMode('real')}>
              {mode === 'real' ? 'Real sending is on' : 'Send for real'}
            </button>
          </div>
          {mode && (
            <p className="pt-1 text-sm">
              <Link href="/send" className="font-medium text-indigo-700 underline">Send your first message →</Link>
            </p>
          )}
        </div>
      )}
    </div>
  )
}

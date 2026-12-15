'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Controller, useForm, type Resolver } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import toast from 'react-hot-toast'
import { Loader2, Send } from 'lucide-react'
import { PasswordInput } from '@/components/ui/PasswordInput'
import { TestWhatsAppPanel } from '@/components/settings/TestWhatsAppPanel'
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard'
import type { SettingFieldView, SettingGroupView } from '@/lib/settings'
import { buildSettingsSchema } from '@/lib/validation/settings'

/**
 * Groups that most people never need to open. Everything is still here and still
 * saved by the same form — it is only folded away, so that the first thing an admin
 * meets on this screen is "your sender" and not "Hard bounce suppression threshold".
 */
const ADVANCED_GROUPS = new Set(['send', 'bounce', 'wasend', 'auth'])

type Values = Record<string, string>

function FieldInput({ field, form }: { field: SettingFieldView; form: ReturnType<typeof useForm<Values>> }) {
  const { register, control } = form
  const id = `setting-${field.key}`

  if (field.type === 'bool') {
    return (
      <Controller
        control={control}
        name={field.key}
        render={({ field: f }) => (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              id={id}
              type="checkbox"
              checked={f.value === 'true'}
              onChange={(e) => f.onChange(e.target.checked ? 'true' : 'false')}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600"
            />
            {f.value === 'true' ? 'On' : 'Off'}
          </label>
        )}
      />
    )
  }

  if (field.secret) {
    return (
      <PasswordInput
        id={id}
        autoComplete="new-password"
        placeholder={field.isSet ? '•••••••• saved — type to replace' : 'Not set'}
        className="field-input"
        {...register(field.key)}
      />
    )
  }

  return (
    <input
      id={id}
      type={field.type === 'int' ? 'number' : 'text'}
      inputMode={field.type === 'int' ? 'numeric' : undefined}
      min={field.type === 'int' ? (field.min ?? 0) : undefined}
      max={field.type === 'int' ? field.max : undefined}
      placeholder={field.defaultValue ? `Default: ${field.defaultValue}` : undefined}
      className="field-input"
      {...register(field.key)}
    />
  )
}

function TestEmailButton() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)

  async function send() {
    setBusy(true)
    setResult(null)
    try {
      const res = await fetch('/api/settings/test-email', { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; to?: string; error?: string }
      setResult(
        res.ok && data.ok
          ? { ok: true, message: `Test email sent to ${data.to}. Check the inbox.` }
          : { ok: false, message: data.error ?? 'The test email could not be sent' }
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border-t border-slate-100 bg-slate-50 px-5 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={send} disabled={busy} className="btn-secondary">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          Send test email
        </button>
        <p className="text-xs text-slate-500">Sends to your own address using the saved settings — save any changes first.</p>
      </div>
      {result && (
        <p role="status" className={`mt-3 text-sm ${result.ok ? 'text-green-700' : 'text-red-600'}`}>
          {result.message}
        </p>
      )}
    </div>
  )
}

export function SettingsForm({ groups }: { groups: SettingGroupView[] }) {
  const router = useRouter()

  const fields = useMemo(() => groups.flatMap((g) => g.fields), [groups])
  const schema = useMemo(
    () => buildSettingsSchema(Object.fromEntries(fields.map((f) => [f.key, { type: f.type, min: f.min, max: f.max }]))),
    [fields]
  )
  const defaultValues = useMemo(() => Object.fromEntries(fields.map((f) => [f.key, f.value])), [fields])

  const form = useForm<Values>({ resolver: zodResolver(schema) as Resolver<Values>, defaultValues })
  const {
    handleSubmit,
    reset,
    getValues,
    formState: { errors, isSubmitting, dirtyFields, isDirty },
  } = form

  useUnsavedChangesGuard(isDirty)

  const essential = groups.filter((g) => !ADVANCED_GROUPS.has(g.group))
  const advanced = groups.filter((g) => ADVANCED_GROUPS.has(g.group))
  const [showAdvanced, setShowAdvanced] = useState(false)
  // A validation error hiding inside the folded section would make Save look broken.
  const advancedHasError = advanced.some((g) => g.fields.some((f) => errors[f.key]))

  async function onSubmit(values: Values) {
    // Send only what the admin actually touched. Besides keeping secrets out of
    // the request unless replaced, this stops an env-derived default being
    // frozen into the database just because the form was saved.
    const changed = Object.fromEntries(Object.keys(dirtyFields).map((k) => [k, values[k]]))
    if (Object.keys(changed).length === 0) {
      toast('Nothing to save')
      return
    }

    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(changed),
    })
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    if (!res.ok) {
      toast.error(data.error ?? 'Could not save settings')
      return
    }

    // Re-baseline: the saved values are the new defaults, secrets go blank again.
    const next = { ...getValues() }
    for (const f of fields) if (f.secret) next[f.key] = ''
    reset(next)
    toast.success('Settings saved')
    router.refresh()
  }

  const renderGroup = (group: SettingGroupView) => (
    <section key={group.group} id={`settings-${group.group}`} className="card scroll-mt-20 overflow-hidden">
          <h2 className="border-b border-slate-100 px-5 py-3 text-sm font-semibold text-slate-900">{group.label}</h2>
          <div className="space-y-4 p-5">
            {group.fields.map((field) => (
              <div key={field.key}>
                <label htmlFor={`setting-${field.key}`} className="field-label">
                  {field.label}
                </label>
                <FieldInput field={field} form={form} />
                {errors[field.key] ? (
                  <p className="field-error">{errors[field.key]?.message}</p>
                ) : (
                  (field.help || field.type === 'csv' || field.max !== undefined) && (
                    <p className="mt-1.5 text-xs text-slate-500">
                      {field.help}
                      {field.type === 'csv' && ' Separate multiple values with commas.'}
                      {field.max !== undefined && ` Allowed: ${field.min ?? 0}–${field.max.toLocaleString('en-IN')}.`}
                    </p>
                  )
                )}
              </div>
            ))}
          </div>
          {group.group === 'smtp' && <TestEmailButton />}
          {group.group === 'whatsapp' && <TestWhatsAppPanel />}
    </section>
  )

  return (
    <div className="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-6">
      {/* Section index: the page is long, so jump straight to a group. */}
      <nav aria-label="Settings sections" className="mb-4 lg:mb-0">
        <ul className="flex flex-wrap gap-1 lg:sticky lg:top-20 lg:flex-col">
          {essential.map((group) => (
            <li key={group.group}>
              <a
                href={`#settings-${group.group}`}
                className="block rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-white hover:text-slate-900"
              >
                {group.label}
              </a>
            </li>
          ))}
          {advanced.length > 0 && (
            <li>
              <a
                href="#settings-advanced"
                onClick={() => setShowAdvanced(true)}
                className="block rounded-lg px-3 py-1.5 text-sm text-slate-500 hover:bg-white hover:text-slate-900"
              >
                Advanced
              </a>
            </li>
          )}
        </ul>
      </nav>

    <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
      <div className="card flex flex-wrap items-center justify-between gap-3 border-indigo-200 bg-indigo-50/60 p-4 text-sm">
        <p className="text-indigo-950">
          <strong>New here?</strong> The guided setup connects your email in one screen and sends you a test.
        </p>
        <Link href="/setup" className="btn-secondary">Open guided setup</Link>
      </div>

      {essential.map((group) => renderGroup(group))}

      {advanced.length > 0 && (
        <details id="settings-advanced" className="scroll-mt-20" open={showAdvanced || advancedHasError} onToggle={(e) => setShowAdvanced((e.currentTarget as HTMLDetailsElement).open)}>
          <summary className="card cursor-pointer list-none px-5 py-4 text-sm font-semibold text-slate-900">
            Advanced settings
            <span className="ml-2 font-normal text-slate-500">sending speed, bounce checking, sign-in security — most people never need these</span>
          </summary>
          <div className="mt-5 space-y-5">{advanced.map((group) => renderGroup(group))}</div>
        </details>
      )}

      {/* Sticky so Save is reachable from any section, not only at the bottom. */}
      <div className="sticky bottom-0 z-10 flex items-center justify-end gap-3 rounded-t-lg border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <p className={`mr-auto text-sm ${isDirty ? 'text-amber-700' : 'text-slate-500'}`} role="status">
          {isDirty ? 'You have unsaved changes.' : 'All changes saved.'}
        </p>
        {isDirty && (
          <button type="button" className="btn-secondary" onClick={() => reset()} disabled={isSubmitting}>
            Discard
          </button>
        )}
        <button type="submit" disabled={isSubmitting || !isDirty} className="btn-primary">
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          Save settings
        </button>
      </div>
    </form>
    </div>
  )
}

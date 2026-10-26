'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm, type Resolver } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import toast from 'react-hot-toast'
import { Loader2, Send } from 'lucide-react'
import type { SettingFieldView, SettingGroupView } from '@/lib/settings'
import { buildSettingsSchema } from '@/lib/validation/settings'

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
      <input
        id={id}
        type="password"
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
      min={field.type === 'int' ? 0 : undefined}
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
    () => buildSettingsSchema(Object.fromEntries(fields.map((f) => [f.key, { type: f.type }]))),
    [fields]
  )
  const defaultValues = useMemo(() => Object.fromEntries(fields.map((f) => [f.key, f.value])), [fields])

  const form = useForm<Values>({ resolver: zodResolver(schema) as Resolver<Values>, defaultValues })
  const {
    handleSubmit,
    reset,
    getValues,
    formState: { errors, isSubmitting, dirtyFields },
  } = form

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

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
      {groups.map((group) => (
        <section key={group.group} className="card overflow-hidden">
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
                  (field.help || field.type === 'csv') && (
                    <p className="mt-1.5 text-xs text-slate-500">
                      {field.help}
                      {field.type === 'csv' && ' Separate multiple values with commas.'}
                    </p>
                  )
                )}
              </div>
            ))}
          </div>
          {group.group === 'smtp' && <TestEmailButton />}
        </section>
      ))}

      <div className="flex justify-end">
        <button type="submit" disabled={isSubmitting} className="btn-primary">
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          Save settings
        </button>
      </div>
    </form>
  )
}

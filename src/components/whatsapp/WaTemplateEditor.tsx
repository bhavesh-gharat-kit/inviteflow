'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import toast from 'react-hot-toast'
import { Loader2, Send, Trash2 } from 'lucide-react'
import { api } from '@/lib/client-api'
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard'
import { ALL_TAGS } from '@/lib/templates/tags'
import {
  WA_CATEGORIES,
  WA_CATEGORY_LABELS,
  WA_HEADER_FORMATS,
  WA_HEADER_FORMAT_LABELS,
  waTemplateInputSchema,
  type WaTemplateFormValues,
  type WaTemplateInput,
} from '@/lib/validation/whatsapp'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'

export interface WaTemplateEditorProps {
  template?: {
    id: string
    name: string
    language: string
    category: string
    status: string
    headerFormat: string
    headerText: string | null
    bodyText: string
    footerText: string | null
    paramMap: string[]
    headerParamMap: string[]
    rejectedReason: string | null
    campaignCount: number
  }
  canSubmit: boolean
}

/** Highest {{n}} in a piece of template text — how many parameters it needs. */
function countPlaceholders(text: string): number {
  const found: number[] = []
  for (const m of text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) found.push(Number.parseInt(m[1], 10))
  return found.length === 0 ? 0 : Math.max(...found)
}

/**
 * The parameter mapping, which is the whole reason this editor exists.
 *
 * A WhatsApp template's copy is Meta's; what this app contributes is the
 * answer to "what goes in {{1}}?". That mapping is positional and invisible in
 * the template text, so the editor shows one row per placeholder, in order,
 * with the merge expression that fills it — and warns about the mistake that
 * actually costs money: an expression with no fallback, which fails to send for
 * every contact whose field is blank.
 */
function ParamRows({
  count,
  values,
  onChange,
  label,
}: {
  count: number
  values: string[]
  onChange: (next: string[]) => void
  label: string
}) {
  if (count === 0) {
    return <p className="text-xs text-slate-500">No placeholders in the {label} — nothing to map.</p>
  }

  return (
    <div className="space-y-2">
      {Array.from({ length: count }, (_, i) => {
        const value = values[i] ?? ''
        const hasFallback = value.includes('|') && value.split('|')[1]?.trim() !== ''
        const isLiteral = /^(['"])[\s\S]*\1$/.test(value.trim())
        return (
          <div key={i}>
            <div className="flex items-center gap-2">
              <code className="w-12 shrink-0 rounded bg-slate-100 px-1.5 py-1 text-center text-xs text-slate-700">
                {`{{${i + 1}}}`}
              </code>
              <input
                className="field-input"
                placeholder="contact.name | there"
                value={value}
                onChange={(e) => {
                  const next = [...values]
                  while (next.length < count) next.push('')
                  next[i] = e.target.value
                  onChange(next.slice(0, count))
                }}
              />
            </div>
            {value.trim() === '' ? (
              <p className="field-error ml-14">Nothing mapped. WhatsApp rejects an empty parameter.</p>
            ) : !hasFallback && !isLiteral ? (
              <p className="mt-1 ml-14 text-xs text-amber-700">
                No fallback. Any contact whose value is blank will fail to send — write it as{' '}
                <code className="rounded bg-amber-50 px-1">{value.split('|')[0].trim()} | something</code>.
              </p>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

export function WaTemplateEditor({ template, canSubmit }: WaTemplateEditorProps) {
  const router = useRouter()
  const [paramMap, setParamMap] = useState<string[]>(template?.paramMap ?? [])
  const [headerParamMap, setHeaderParamMap] = useState<string[]>(template?.headerParamMap ?? [])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [leaving, setLeaving] = useState(false)

  // Meta owns the copy once it has accepted it; only the mapping stays ours.
  const copyLocked = Boolean(template && template.status !== 'LOCAL' && template.status !== 'REJECTED')

  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<WaTemplateFormValues, unknown, WaTemplateInput>({
    resolver: zodResolver(waTemplateInputSchema),
    defaultValues: {
      name: template?.name ?? '',
      language: template?.language ?? 'en',
      category: (template?.category as WaTemplateFormValues['category']) ?? 'MARKETING',
      headerFormat: (template?.headerFormat as WaTemplateFormValues['headerFormat']) ?? 'NONE',
      headerText: template?.headerText ?? '',
      bodyText: template?.bodyText ?? '',
      footerText: template?.footerText ?? '',
      paramMap: template?.paramMap ?? [],
      headerParamMap: template?.headerParamMap ?? [],
    },
  })

  const bodyText = useWatch({ control, name: 'bodyText' }) ?? ''
  const headerText = useWatch({ control, name: 'headerText' }) ?? ''
  const headerFormat = useWatch({ control, name: 'headerFormat' }) ?? 'NONE'

  const bodyCount = useMemo(() => countPlaceholders(bodyText), [bodyText])
  const headerCount = useMemo(() => (headerFormat === 'TEXT' ? countPlaceholders(headerText) : 0), [headerText, headerFormat])

  useUnsavedChangesGuard((isDirty || paramsDirty(template, paramMap, headerParamMap)) && !leaving)

  async function onSave(values: WaTemplateInput) {
    const payload = { ...values, paramMap: paramMap.slice(0, bodyCount), headerParamMap: headerParamMap.slice(0, headerCount) }
    try {
      const saved = await api<{ template: { id: string } }>(
        template ? `/api/wa/templates/${template.id}` : '/api/wa/templates',
        template ? 'PATCH' : 'POST',
        payload,
        { quiet: true }
      )
      setLeaving(true)
      toast.success(template ? 'Template saved' : 'Template created — submit it to Meta when the copy is final')
      router.push(`/whatsapp/templates/${template?.id ?? saved.template.id}`)
      router.refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save the template'
      if (/name/i.test(message)) setError('name', { message })
      else toast.error(message)
    }
  }

  async function onSubmitToMeta() {
    if (!template) return
    setSubmitting(true)
    try {
      const result = await api<{ status: string }>(`/api/wa/templates/${template.id}/submit`, 'POST', {}, { quiet: true })
      toast.success(
        result.status === 'APPROVED'
          ? 'Approved by Meta straight away — this template can be sent.'
          : 'Submitted. Meta review usually takes minutes to a day; sync to check.',
        { duration: 7000 }
      )
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Meta refused the submission')
    } finally {
      setSubmitting(false)
    }
  }

  async function onDelete() {
    if (!template) return
    try {
      await api(`/api/wa/templates/${template.id}`, 'DELETE', undefined, { quiet: true })
      setLeaving(true)
      toast.success('Template deleted')
      router.push('/whatsapp/templates')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete the template')
    }
  }

  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-5" noValidate>
      {copyLocked && (
        <div className="card border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
          Meta has this template ({template?.status.toLowerCase()}), so its copy cannot be edited here — a recipient
          would then see something different from what this screen says. The parameter mapping below is still yours to
          correct. To change the wording, create a new template.
        </div>
      )}
      {template?.rejectedReason && (
        <div className="card border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <strong>Meta rejected this template:</strong> {template.rejectedReason}
        </div>
      )}

      <div className="card space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="name" className="field-label">Template name</label>
            <input id="name" className="field-input" placeholder="hackathon_2026_invite" disabled={copyLocked} {...register('name')} />
            {errors.name && <p className="field-error">{errors.name.message}</p>}
            <p className="mt-1 text-xs text-slate-500">Lowercase, digits and underscores. Meta rejects anything else.</p>
          </div>
          <div>
            <label htmlFor="language" className="field-label">Language</label>
            <input id="language" className="field-input" placeholder="en" disabled={copyLocked} {...register('language')} />
            {errors.language && <p className="field-error">{errors.language.message}</p>}
            <p className="mt-1 text-xs text-slate-500">
              Meta code: <code className="rounded bg-slate-100 px-1">en</code>,{' '}
              <code className="rounded bg-slate-100 px-1">en_US</code>, <code className="rounded bg-slate-100 px-1">hi</code>.
              A template is identified by name <em>and</em> language.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="category" className="field-label">Category</label>
            <select id="category" className="field-input" disabled={copyLocked} {...register('category')}>
              {WA_CATEGORIES.map((c) => (
                <option key={c} value={c}>{WA_CATEGORY_LABELS[c]}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              Marketing needs opt-in and is billed at the marketing rate. Meta may recategorise on submission, and its
              decision is what you are charged for.
            </p>
          </div>
          <div>
            <label htmlFor="headerFormat" className="field-label">Header</label>
            <select id="headerFormat" className="field-input" disabled={copyLocked} {...register('headerFormat')}>
              {WA_HEADER_FORMATS.map((f) => (
                <option key={f} value={f}>{WA_HEADER_FORMAT_LABELS[f]}</option>
              ))}
            </select>
            {headerFormat !== 'NONE' && headerFormat !== 'TEXT' && (
              <p className="mt-1 text-xs text-slate-500">
                Each campaign using this template supplies the {headerFormat.toLowerCase()} as a public https URL.
              </p>
            )}
          </div>
        </div>

        {headerFormat === 'TEXT' && (
          <div>
            <label htmlFor="headerText" className="field-label">Header text</label>
            <input id="headerText" className="field-input" maxLength={60} disabled={copyLocked} {...register('headerText')} />
            {errors.headerText && <p className="field-error">{errors.headerText.message}</p>}
            <p className="mt-1 text-xs text-slate-500">At most 60 characters, and at most one {'{{1}}'}.</p>
          </div>
        )}

        <div>
          <label htmlFor="bodyText" className="field-label">Message body</label>
          <textarea
            id="bodyText"
            rows={6}
            className="field-input font-mono text-sm"
            placeholder={'Hi {{1}}, you are invited to {{2}} on {{3}}. Reply YES to confirm.'}
            disabled={copyLocked}
            {...register('bodyText')}
          />
          {errors.bodyText && <p className="field-error">{errors.bodyText.message}</p>}
          <p className="mt-1 text-xs text-slate-500">
            Numbered placeholders, not merge tags: WhatsApp templates take {'{{1}}'}, {'{{2}}'} and so on, and what goes
            in them is mapped below. At most 1024 characters.
          </p>
        </div>

        <div>
          <label htmlFor="footerText" className="field-label">Footer (optional)</label>
          <input id="footerText" className="field-input" maxLength={60} disabled={copyLocked} {...register('footerText')} />
          {errors.footerText && <p className="field-error">{errors.footerText.message}</p>}
          <p className="mt-1 text-xs text-slate-500">
            A good place for &ldquo;Reply STOP to opt out&rdquo; — replies of STOP are honoured automatically either way.
          </p>
        </div>
      </div>

      <div className="card space-y-4 p-5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Parameter mapping</h2>
          <p className="mt-1 text-xs text-slate-600">
            What fills each placeholder, in order. These are the same merge tags the email templates use, so one contact
            record drives both channels. A fallback after <code className="rounded bg-slate-100 px-1">|</code> is not
            optional in practice: WhatsApp rejects an empty parameter outright, so a blank field means that message does
            not send at all.
          </p>
        </div>

        {headerCount > 0 && (
          <div>
            <h3 className="field-label">Header</h3>
            <ParamRows count={headerCount} values={headerParamMap} onChange={setHeaderParamMap} label="header" />
          </div>
        )}

        <div>
          <h3 className="field-label">Body</h3>
          <ParamRows count={bodyCount} values={paramMap} onChange={setParamMap} label="body" />
        </div>

        <details className="text-xs text-slate-600">
          <summary className="cursor-pointer font-medium text-slate-700">Available merge tags</summary>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {ALL_TAGS.map((t) => (
              <li key={t.path}>
                <code className="rounded bg-slate-100 px-1">{t.path}</code> — {t.label}
                {t.suggestFallback && <span className="text-slate-500"> (try {`${t.path} | ${t.suggestFallback}`})</span>}
              </li>
            ))}
            <li>
              <code className="rounded bg-slate-100 px-1">contact.custom.&lt;column&gt;</code> — any imported column
            </li>
            <li>
              <code className="rounded bg-slate-100 px-1">&quot;a literal&quot;</code> — the same text for everybody
            </li>
          </ul>
        </details>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={isSubmitting} className="btn-primary">
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {template ? 'Save' : 'Create template'}
        </button>

        {template && canSubmit && template.status !== 'APPROVED' && template.status !== 'PENDING' && (
          <button type="button" onClick={onSubmitToMeta} disabled={submitting} className="btn-secondary">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Submit to Meta for approval
          </button>
        )}

        <Link href="/whatsapp/templates" className="text-sm text-slate-600 hover:text-slate-900">Cancel</Link>

        {template && (
          <button type="button" onClick={() => setConfirmDelete(true)} className="ml-auto btn-danger">
            <Trash2 className="h-4 w-4" />
            Delete
          </button>
        )}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this template?"
        confirmLabel="Delete"
        danger
        onConfirm={onDelete}
      >
        <p>
          {template?.campaignCount
            ? `${template.campaignCount} campaign(s) use this template, so the delete will be refused — their send history depends on it.`
            : 'It is deleted at Meta as well, so it can no longer be sent. This cannot be undone.'}
        </p>
      </ConfirmDialog>

    </form>
  )
}

/** The mapping lives outside react-hook-form, so dirtiness is tracked by hand. */
function paramsDirty(
  template: WaTemplateEditorProps['template'],
  paramMap: string[],
  headerParamMap: string[]
): boolean {
  const before = JSON.stringify([template?.paramMap ?? [], template?.headerParamMap ?? []])
  return before !== JSON.stringify([paramMap, headerParamMap])
}

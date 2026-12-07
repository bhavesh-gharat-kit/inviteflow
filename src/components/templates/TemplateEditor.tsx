'use client'

import { useEffect, useRef, useState } from 'react'
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { ArrowLeft, Loader2, Save, Send, Search } from 'lucide-react'
import { api } from '@/lib/client-api'
import { CONTACT_TAGS, EVENT_TAGS, LINK_TAGS, type TagDef } from '@/lib/templates/tags'
import { discoverVariables, type RenderWarning } from '@/lib/templates/render'
import { templateInputSchema } from '@/lib/validation/templates'

export interface ContactOption {
  id: string
  label: string
  hint: string
}

interface Props {
  template?: { id: string; name: string; subject: string; htmlBody: string; textBody: string; version: number }
  initial: { name: string; subject: string; htmlBody: string; textBody: string }
  contacts: ContactOption[]
  canWrite: boolean
}

type FieldKey = 'subject' | 'htmlBody' | 'textBody'
interface Preview {
  subject: string
  html: string
  text: string
  warnings: RenderWarning[]
}

const SAMPLE = '__sample__'

export function TemplateEditor({ template, initial, contacts: initialContacts, canWrite }: Props) {
  const router = useRouter()
  const [name, setName] = useState(initial.name)
  const [subject, setSubject] = useState(initial.subject)
  const [htmlBody, setHtmlBody] = useState(initial.htmlBody)
  const [textBody, setTextBody] = useState(initial.textBody)
  const [errors, setErrors] = useState<Partial<Record<'name' | FieldKey, string>>>({})
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [version, setVersion] = useState(template?.version ?? 0)
  const [templateId, setTemplateId] = useState(template?.id)
  // What is saved on the server; anything different is an unsaved edit.
  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    JSON.stringify([initial.name, initial.subject, initial.htmlBody, initial.textBody])
  )
  useUnsavedChangesGuard(canWrite && savedSnapshot !== JSON.stringify([name, subject, htmlBody, textBody]))

  const subjectRef = useRef<HTMLInputElement>(null)
  const htmlRef = useRef<HTMLTextAreaElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const lastField = useRef<FieldKey>('htmlBody')
  const setters: Record<FieldKey, (v: string) => void> = { subject: setSubject, htmlBody: setHtmlBody, textBody: setTextBody }
  const values: Record<FieldKey, string> = { subject, htmlBody, textBody }

  // ---- contact picker
  const [contacts, setContacts] = useState(initialContacts)
  const [contactId, setContactId] = useState(SAMPLE)
  const [search, setSearch] = useState('')
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  function onSearch(v: string) {
    setSearch(v)
    clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(async () => {
      const q = v.trim()
      if (q.length < 2) return setContacts(initialContacts)
      try {
        const res = await api<{ contacts: { id: string; email: string | null; name: string | null; organisation: string | null; city: string | null }[] }>(
          `/api/contacts?q=${encodeURIComponent(q)}`, 'GET', undefined, { quiet: true })
        setContacts(res.contacts.map((c) => ({ id: c.id, label: c.organisation ?? c.name ?? c.email ?? 'Unnamed', hint: [c.email, c.city].filter(Boolean).join(' · ') })))
      } catch { /* keep the previous options */ }
    }, 250)
  }

  // ---- live preview (debounced; renders unsaved content on the server)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [tab, setTab] = useState<'html' | 'text'>('html')

  useEffect(() => {
    let cancelled = false
    const t = setTimeout(async () => {
      try {
        const res = await api<Preview>('/api/templates/preview', 'POST', { subject, htmlBody, textBody, contactId: contactId === SAMPLE ? null : contactId }, { quiet: true })
        if (!cancelled) {
          setPreview(res)
          setPreviewError(null)
        }
      } catch (err) {
        if (!cancelled) setPreviewError(err instanceof Error ? err.message : 'Preview failed')
      }
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [subject, htmlBody, textBody, contactId])

  // ---- palette: insert at the cursor of whichever field was last focused
  function insert(tag: TagDef, withFallback: boolean) {
    const field = lastField.current
    const el = (field === 'subject' ? subjectRef : field === 'htmlBody' ? htmlRef : textRef).current
    const text = `{{${tag.path}${withFallback && tag.suggestFallback ? `|${tag.suggestFallback}` : ''}}}`
    const current = values[field]
    const start = el?.selectionStart ?? current.length
    const end = el?.selectionEnd ?? current.length
    setters[field](current.slice(0, start) + text + current.slice(end))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + text.length, start + text.length)
    })
  }

  const used = [...new Map([subject, htmlBody, textBody].flatMap((b) => discoverVariables(b)).map((v) => [v.path, v])).values()]

  async function save() {
    const parsed = templateInputSchema.safeParse({ name, subject, htmlBody, textBody })
    if (!parsed.success) {
      const e: typeof errors = {}
      for (const i of parsed.error.issues) e[i.path[0] as keyof typeof e] ??= i.message
      setErrors(e)
      toast.error('Fix the highlighted fields first')
      return
    }
    setErrors({})
    setSaving(true)
    try {
      if (templateId) {
        const res = await api<{ template: { version: number } }>(`/api/templates/${templateId}`, 'PATCH', { ...parsed.data, version }, { quiet: true })
        setVersion(res.template.version)
        setSavedSnapshot(JSON.stringify([name, subject, htmlBody, textBody]))
        toast.success('Template saved')
        router.refresh()
      } else {
        const res = await api<{ template: { id: string; version: number } }>('/api/templates', 'POST', parsed.data, { quiet: true })
        setSavedSnapshot(JSON.stringify([name, subject, htmlBody, textBody]))
        toast.success('Template created')
        setTemplateId(res.template.id)
        setVersion(res.template.version)
        router.replace(`/templates/${res.template.id}`)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save'
      if (/name/i.test(message) && /exists/i.test(message)) setErrors({ name: message })
      else toast.error(message, { duration: 8000 })
    } finally {
      setSaving(false)
    }
  }

  async function sendTest() {
    setSending(true)
    try {
      const res = await api<{ to: string; warnings: RenderWarning[] }>('/api/templates/test-send', 'POST', { subject, htmlBody, textBody, contactId: contactId === SAMPLE ? null : contactId }, { quiet: true })
      toast.success(`Test email sent to ${res.to}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send the test', { duration: 10_000 })
    } finally {
      setSending(false)
    }
  }

  const err = (k: keyof typeof errors) => errors[k] && <p className="field-error">{errors[k]}</p>

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <Link href="/templates" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" />
        All templates
      </Link>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-slate-900">{templateId ? 'Edit template' : 'New template'}</h1>
        {canWrite && (
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={sendTest} disabled={sending}>
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Send test to me
            </button>
            <button type="button" className="btn-primary" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save
            </button>
          </div>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* ---------------- editor ---------------- */}
        <div className="space-y-4">
          <div className="card space-y-4 p-5">
            <div>
              <label htmlFor="t-name" className="field-label">Template name</label>
              <input id="t-name" className="field-input" value={name} onChange={(e) => setName(e.target.value)} disabled={!canWrite} maxLength={150} />
              {err('name')}
            </div>
            <div>
              <label htmlFor="t-subject" className="field-label">Subject</label>
              <input id="t-subject" ref={subjectRef} className="field-input" value={subject} onFocus={() => (lastField.current = 'subject')} onChange={(e) => setSubject(e.target.value)} disabled={!canWrite} maxLength={300} />
              {err('subject')}
            </div>
            <div>
              <label htmlFor="t-html" className="field-label">HTML body</label>
              <textarea id="t-html" ref={htmlRef} rows={14} spellCheck={false} className="field-input font-mono text-xs" value={htmlBody} onFocus={() => (lastField.current = 'htmlBody')} onChange={(e) => setHtmlBody(e.target.value)} disabled={!canWrite} />
              {err('htmlBody')}
            </div>
            <div>
              <label htmlFor="t-text" className="field-label">Plain-text body</label>
              <textarea id="t-text" ref={textRef} rows={10} className="field-input font-mono text-xs" value={textBody} onFocus={() => (lastField.current = 'textBody')} onChange={(e) => setTextBody(e.target.value)} disabled={!canWrite} />
              {err('textBody')}
              <p className="mt-1.5 text-xs text-slate-500">Both bodies are required — every email is sent as multipart/alternative. The plain-text body is not HTML-escaped.</p>
            </div>
          </div>

          {canWrite && (
            <div className="card p-5">
              <h2 className="text-sm font-semibold text-slate-900">Merge tags</h2>
              <p className="mt-1 text-xs text-slate-500">Click to insert at the cursor in whichever field you last used. “+ fallback” inserts <code>{'{{tag|fallback}}'}</code>, used when a contact’s field is blank.</p>
              {[['Contact', CONTACT_TAGS], ['Event', EVENT_TAGS], ['Links', LINK_TAGS]].map(([title, tags]) => (
                <div key={title as string} className="mt-3">
                  <p className="mb-1.5 text-xs font-medium text-slate-500">{title as string}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {(tags as TagDef[]).map((t) => (
                      <span key={t.path} className="inline-flex overflow-hidden rounded-md border border-slate-300 text-xs">
                        <button type="button" title={t.description || t.path} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(t, false)} className="bg-white px-2 py-1 font-mono hover:bg-indigo-50">
                          {t.path}
                        </button>
                        {t.suggestFallback && (
                          <button type="button" title={`Insert with fallback “${t.suggestFallback}”`} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(t, true)} className="border-l border-slate-300 bg-slate-50 px-1.5 py-1 text-slate-500 hover:bg-indigo-50">
                            +fb
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
              <p className="mt-3 text-xs text-slate-500">
                Also: <code>{'{{contact.custom.Column name}}'}</code> for imported columns, and <code>{'{{{tag}}}'}</code> to insert without escaping.
              </p>
            </div>
          )}

          <div className="card p-5">
            <h2 className="text-sm font-semibold text-slate-900">Tags used in this template</h2>
            {used.length === 0 ? (
              <p className="mt-1 text-sm text-slate-500">None yet.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm">
                {used.map((v) => (
                  <li key={v.path} className="flex items-center gap-2">
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{v.path}</code>
                    {!v.known && <span className="text-xs font-medium text-red-600">unknown — renders empty</span>}
                    {v.known && !v.hasFallback && v.path.startsWith('contact.') && <span className="text-xs text-amber-600">no fallback</span>}
                    {v.raw && <span className="text-xs text-slate-500">raw</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* ---------------- preview ---------------- */}
        <div className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <div className="card p-5">
            <h2 className="text-sm font-semibold text-slate-900">Preview as</h2>
            <div className="relative mt-2">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
              <input value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search contacts to preview with…" className="field-input pl-9" aria-label="Search contacts" />
            </div>
            <select aria-label="Preview contact" value={contactId} onChange={(e) => setContactId(e.target.value)} className="field-input mt-2">
              <option value={SAMPLE}>Sample contact (Example Academy, Pune)</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>{c.label}{c.hint ? ` — ${c.hint}` : ''}</option>
              ))}
            </select>
          </div>

          <div className="card overflow-hidden">
            <div className="border-b border-slate-200 p-4">
              <p className="text-xs font-medium text-slate-500">Subject</p>
              <p className="mt-0.5 text-sm font-medium text-slate-900" data-testid="preview-subject">{preview?.subject || <span className="text-slate-400">—</span>}</p>
            </div>
            <div className="flex border-b border-slate-200 text-sm">
              {(['html', 'text'] as const).map((k) => (
                <button key={k} type="button" onClick={() => setTab(k)} className={`px-4 py-2 font-medium ${tab === k ? 'border-b-2 border-indigo-600 text-indigo-700' : 'text-slate-500 hover:text-slate-800'}`}>
                  {k === 'html' ? 'HTML' : 'Plain text'}
                </button>
              ))}
            </div>
            {tab === 'html' ? (
              // sandbox="" = no scripts, no forms, no same-origin: author HTML (or a {{{raw}}} tag) cannot run in the editor.
              <iframe title="HTML preview" sandbox="" srcDoc={preview?.html ?? ''} className="h-[460px] w-full bg-white" />
            ) : (
              <pre data-testid="preview-text" className="h-[460px] overflow-auto p-4 text-sm whitespace-pre-wrap text-slate-800">{preview?.text}</pre>
            )}
          </div>

          {previewError && <p className="field-error">{previewError}</p>}
          {preview && preview.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-medium">Heads-up for this contact</p>
              <ul className="mt-1 list-disc pl-5 text-xs">
                {preview.warnings.map((w) => <li key={`${w.kind}:${w.tag}`}>{w.message}</li>)}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

'use client'

import { useRef, useState } from 'react'
import { CheckCircle2, FileSpreadsheet, Loader2, Upload } from 'lucide-react'
import { api } from '@/lib/client-api'
import { cn } from '@/lib/utils'

export interface ListOption {
  id: string
  name: string
  memberCount: number
}

interface UploadResult {
  id: string
  headers: string[]
  mapping: Record<string, string>
}

interface ImportSummary {
  counts: { new: number; existing: number; invalid: number; suppressed: number; duplicate_in_file: number }
  /** Of counts.new, how many have no email address — kept as contacts, never mailable. */
  newWithoutEmail: number
}

interface Props {
  lists: ListOption[]
  onListsChange: (lists: ListOption[]) => void
  selected: string[]
  onSelectedChange: (ids: string[]) => void
  canUpload: boolean
}

/** "Hackathon colleges.xlsx" → "Hackathon colleges". */
function listNameFrom(filename: string): string {
  return filename.replace(/\.(csv|xlsx)$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 140) || 'Imported people'
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`

/**
 * Step 1 — "Who is this for?"
 *
 * Either tick lists that already exist, or drop in a spreadsheet. The spreadsheet
 * path hides the entire import screen: the columns are matched automatically (the
 * same matcher, including remembered mappings, the advanced importer uses), a list
 * named after the file is made, and the people are added to it. The one question
 * it will ever ask is "which column has the email addresses?", and only when it
 * could not tell.
 */
export function WhoStep({ lists, onListsChange, selected, onSelectedChange, canUpload }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<{ list: string; text: string[] } | null>(null)
  const [needsEmail, setNeedsEmail] = useState<{ upload: UploadResult; filename: string; header: string } | null>(null)

  const total = lists.filter((l) => selected.includes(l.id)).reduce((sum, l) => sum + l.memberCount, 0)

  function toggle(id: string) {
    onSelectedChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])
  }

  async function createList(base: string): Promise<{ id: string; name: string }> {
    // A second upload of "Colleges.xlsx" must not fail on the unique name.
    for (const name of [base, `${base} (${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })})`, `${base} (${Math.random().toString(36).slice(2, 6)})`]) {
      try {
        const res = await api<{ list: { id: string } }>('/api/lists', 'POST', { name }, { quiet: true })
        return { id: res.list.id, name }
      } catch (err) {
        if (!/already exists/i.test(err instanceof Error ? err.message : '')) throw err
      }
    }
    throw new Error('Could not create a list for this file — rename the file and try again.')
  }

  async function finish(upload: UploadResult, mapping: Record<string, string>, filename: string) {
    setBusy('Adding the people to a new list…')
    let created: { id: string; name: string } | null = null
    try {
      created = await createList(listNameFrom(filename))
      const res = await api<{ report: ImportSummary }>(`/api/import/${upload.id}/commit`, 'POST', { mapping, listId: created.id }, { quiet: true })
      const fresh = await api<{ lists: ListOption[] }>('/api/lists', 'GET', undefined, { quiet: true })
      onListsChange(fresh.lists)
      onSelectedChange([...new Set([...selected, created.id])])

      const c = res.report.counts
      const noEmail = res.report.newWithoutEmail
      const lines = [`${plural(c.new + c.existing, 'person', 'people')} added to “${created.name}”.`]
      if (noEmail > 0) lines.push(`${plural(noEmail, 'person', 'people')} in the file ${noEmail === 1 ? 'has' : 'have'} no email address, so they will be skipped when you send.`)
      if (c.existing > 0) lines.push(`${plural(c.existing, 'person', 'people')} ${c.existing === 1 ? 'was' : 'were'} already in your contacts — no duplicates were made.`)
      if (c.duplicate_in_file > 0) lines.push(`${plural(c.duplicate_in_file, 'row')} repeated an email address already in the file and ${c.duplicate_in_file === 1 ? 'was' : 'were'} ignored.`)
      if (c.invalid > 0) lines.push(`${plural(c.invalid, 'row')} had an email address that does not look right and ${c.invalid === 1 ? 'was' : 'were'} left out.`)
      if (c.suppressed > 0) lines.push(`${plural(c.suppressed, 'person', 'people')} had unsubscribed before and ${c.suppressed === 1 ? 'was' : 'were'} left out.`)
      setSummary({ list: created.name, text: lines })
    } catch (err) {
      // Do not leave an empty list behind when the import itself failed.
      if (created) await api(`/api/lists/${created.id}`, 'DELETE', undefined, { quiet: true }).catch(() => {})
      setError(err instanceof Error ? err.message : 'Something went wrong reading that file.')
    } finally {
      setBusy(null)
    }
  }

  async function onFile(file: File) {
    setError(null)
    setSummary(null)
    setNeedsEmail(null)
    if (!/\.(csv|xlsx)$/i.test(file.name)) {
      setError('Please choose a spreadsheet saved as .xlsx or .csv.')
      return
    }
    setBusy('Reading your file…')
    try {
      const form = new FormData()
      form.set('file', file)
      const res = await fetch('/api/import/upload', { method: 'POST', body: form })
      const data = (await res.json().catch(() => ({}))) as Partial<UploadResult> & { error?: string }
      if (!res.ok || !data.id || !data.headers || !data.mapping) {
        setError(data.error ?? 'That file could not be read.')
        return
      }
      const upload = data as UploadResult
      const emailHeader = upload.headers.find((h) => upload.mapping[h] === 'email')
      if (!emailHeader) {
        // The one thing it genuinely cannot guess.
        setNeedsEmail({ upload, filename: file.name, header: upload.headers[0] ?? '' })
        setBusy(null)
        return
      }
      await finish(upload, upload.mapping, file.name)
    } catch {
      setError('Upload failed — check your connection and try again.')
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Who is this message for?</h2>
        <p className="mt-1 text-sm text-slate-600">Choose a group of people you already have, or add a new group from a spreadsheet.</p>
      </div>

      {lists.length > 0 && (
        <div className="space-y-2" role="group" aria-label="Your groups">
          {lists.map((l) => {
            const on = selected.includes(l.id)
            return (
              <label
                key={l.id}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-xl border p-4 transition-colors',
                  on ? 'border-indigo-500 bg-indigo-50/60' : 'border-slate-200 bg-white hover:border-slate-300'
                )}
              >
                <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={on} onChange={() => toggle(l.id)} />
                <span className="flex-1 font-medium text-slate-900">{l.name}</span>
                <span className="text-sm text-slate-500">{plural(l.memberCount, 'person', 'people')}</span>
              </label>
            )
          })}
        </div>
      )}

      {selected.length > 0 && (
        <p className="text-sm text-slate-700">
          Up to <strong>{plural(total, 'person', 'people')}</strong> selected. People who unsubscribed or have no email are
          skipped automatically — you will see the exact number before anything is sent.
        </p>
      )}

      {canUpload && (
        <div>
          {summary ? (
            <div className="card flex items-start gap-3 border-green-200 bg-green-50 p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-600" />
              <div className="text-sm text-green-900">
                {summary.text.map((t) => <p key={t}>{t}</p>)}
                <button type="button" className="mt-2 text-green-800 underline" onClick={() => setSummary(null)}>Add another file</button>
              </div>
            </div>
          ) : needsEmail ? (
            <div className="card space-y-3 p-4">
              <p className="text-sm text-slate-800">We could not tell which column has the email addresses. Which one is it?</p>
              <select className="field-input max-w-xs" aria-label="Email column" value={needsEmail.header} onChange={(e) => setNeedsEmail({ ...needsEmail, header: e.target.value })}>
                {needsEmail.upload.headers.map((h) => <option key={h} value={h}>{h}</option>)}
              </select>
              <div className="flex gap-2">
                <button type="button" className="btn-primary" disabled={busy !== null} onClick={() => { const n = needsEmail; setNeedsEmail(null); void finish(n.upload, { ...n.upload.mapping, [n.header]: 'email' }, n.filename) }}>
                  Use this column
                </button>
                <button type="button" className="btn-secondary" onClick={() => setNeedsEmail(null)}>Cancel</button>
              </div>
            </div>
          ) : (
            <div
              onDragOver={(e) => { e.preventDefault(); setOver(true) }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) void onFile(f) }}
              className={cn('card flex flex-col items-center gap-2 border-2 border-dashed px-6 py-8 text-center', over ? 'border-indigo-500 bg-indigo-50/40' : 'border-slate-300')}
            >
              {busy ? <Loader2 className="h-7 w-7 animate-spin text-indigo-600" /> : <FileSpreadsheet className="h-7 w-7 text-slate-400" />}
              <p className="text-sm font-medium text-slate-800">{busy ?? (lists.length > 0 ? 'Or add a new group from a spreadsheet' : 'Add your people from a spreadsheet')}</p>
              {!busy && (
                <>
                  <button type="button" className="btn-secondary" onClick={() => input.current?.click()}>
                    <Upload className="h-4 w-4" />
                    Choose a spreadsheet
                  </button>
                  <p className="text-xs text-slate-500">Excel (.xlsx) or .csv. The first row should be the column names, with one column of email addresses.</p>
                </>
              )}
              <input
                ref={input}
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                aria-label="Spreadsheet of people"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = '' }}
              />
            </div>
          )}
          {error && <p className="field-error mt-2 text-sm" role="alert">{error}</p>}
        </div>
      )}

      {lists.length === 0 && !canUpload && (
        <p className="text-sm text-slate-600">There are no groups of people yet. Ask someone with access to add some.</p>
      )}
    </div>
  )
}

'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { ArrowLeft, CheckCircle2, Eye, Loader2, Trash2 } from 'lucide-react'
import { api } from '@/lib/client-api'
import { ImportCounts } from '@/components/import/ImportCounts'
import { UndoImportButton } from '@/components/import/UndoImportButton'
import { IMPORT_TARGETS, IMPORT_TARGET_LABELS, ROW_KIND_LABELS, type ImportMapping, type ImportReport, type ImportTarget, type RowKind } from '@/lib/validation/import'
import { CONTACT_FIELD_KEYS } from '@/lib/validation/contacts'

interface Props {
  batchId: string
  filename: string
  headers: string[]
  sampleRows: string[][]
  initialMapping: ImportMapping
  mappingRemembered: boolean
  lists: { id: string; name: string }[]
}

const KIND_BADGE: Record<RowKind, string> = {
  new: 'bg-green-50 text-green-700',
  duplicate_in_file: 'bg-slate-100 text-slate-700',
  existing: 'bg-slate-100 text-slate-700',
  invalid: 'bg-red-50 text-red-700',
  suppressed: 'bg-amber-50 text-amber-700',
}

/** Problems with a mapping that can be spotted without asking the server. */
function mappingProblem(mapping: ImportMapping, headers: string[]): string | null {
  const seen = new Map<string, string>()
  for (const h of headers) {
    const t = mapping[h]
    if (t === 'custom' || t === 'skip') continue
    const prev = seen.get(t)
    if (prev) return `“${prev}” and “${h}” are both mapped to ${IMPORT_TARGET_LABELS[t]}. Map each field once.`
    seen.set(t, h)
  }
  if (!['email', 'name', 'organisation', 'phone', 'website'].some((k) => seen.has(k))) {
    return 'Map an Email column, or a Name / Organisation / Phone / Website column, so each row can be identified.'
  }
  return null
}

export function ImportWizard({ batchId, filename, headers, sampleRows, initialMapping, mappingRemembered, lists }: Props) {
  const router = useRouter()
  const [mapping, setMapping] = useState<ImportMapping>(initialMapping)
  const [listMode, setListMode] = useState<'none' | 'existing' | 'new'>('none')
  const [listId, setListId] = useState('')
  const [newListName, setNewListName] = useState('')
  const [report, setReport] = useState<ImportReport | null>(null)
  const [done, setDone] = useState<ImportReport | null>(null)
  const [busy, setBusy] = useState<'preview' | 'commit' | 'discard' | null>(null)

  const problem = useMemo(() => mappingProblem(mapping, headers), [mapping, headers])
  const listProblem =
    listMode === 'existing' && !listId ? 'Choose a list.' : listMode === 'new' && !newListName.trim() ? 'Name the new list.' : null

  const runBody = () => ({
    mapping,
    listId: listMode === 'existing' ? listId : null,
    newListName: listMode === 'new' ? newListName.trim() : null,
  })

  function change(header: string, target: ImportTarget) {
    setMapping((m) => ({ ...m, [header]: target }))
    setReport(null) // a preview of the old mapping is no longer the truth
  }

  async function preview() {
    setBusy('preview')
    try {
      setReport((await api<{ report: ImportReport }>(`/api/import/${batchId}/preview`, 'POST', runBody())).report)
    } finally {
      setBusy(null)
    }
  }

  async function commit() {
    setBusy('commit')
    try {
      const res = await api<{ report: ImportReport }>(`/api/import/${batchId}/commit`, 'POST', runBody())
      setDone(res.report)
      toast.success(`Imported ${res.report.counts.new.toLocaleString()} contacts`)
    } finally {
      setBusy(null)
    }
  }

  async function discard() {
    setBusy('discard')
    try {
      await api(`/api/import/${batchId}`, 'DELETE')
      toast.success('Upload discarded')
      router.push('/import')
    } finally {
      setBusy(null)
    }
  }

  if (done) {
    return (
      <div className="space-y-5">
        <div className="card flex items-start gap-3 p-5">
          <CheckCircle2 className="mt-0.5 h-5 w-5 text-green-600" />
          <div>
            <h2 className="font-semibold text-slate-900">Import complete</h2>
            <p className="mt-1 text-sm text-slate-600">
              {done.counts.new.toLocaleString()} contacts created in {(done.durationMs / 1000).toFixed(1)}s
              {done.listMembersAdded > 0 && `, ${done.listMembersAdded.toLocaleString()} added to the list`}.
            </p>
          </div>
        </div>
        <ImportCounts counts={done.counts} total={done.totalRows} newWithoutEmail={done.newWithoutEmail} />
        <div className="flex gap-2">
          <Link href="/contacts" className="btn-primary">View contacts</Link>
          <UndoImportButton id={batchId} filename={filename} />
          <Link href="/import" className="btn-secondary">All imports</Link>
        </div>
      </div>
    )
  }

  const blocked = Boolean(problem || listProblem)

  return (
    <div className="space-y-6">
      <section className="card overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="font-semibold text-slate-900">1. Map the columns</h2>
          <p className="mt-1 text-sm text-slate-600">
            Choose where each column goes. Columns marked “Custom field” are kept on the contact under their own header name.
            {mappingRemembered && <span className="ml-1 font-medium text-indigo-700">Mapping restored from a previous file with the same columns.</span>}
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Column in file</th>
                <th className="px-4 py-3 font-medium">First values</th>
                <th className="px-4 py-3 font-medium">Goes to</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {headers.map((h, i) => (
                <tr key={h}>
                  <td className="px-4 py-3 font-mono text-xs text-slate-900">{h}</td>
                  <td className="max-w-xs px-4 py-3 text-xs text-slate-500">
                    {sampleRows.slice(0, 3).map((r, j) => (
                      <p key={j} className="truncate">{r[i] || <span className="text-slate-300">(blank)</span>}</p>
                    ))}
                  </td>
                  <td className="px-4 py-3">
                    <select aria-label={`Mapping for ${h}`} value={mapping[h]} onChange={(e) => change(h, e.target.value as ImportTarget)} className="field-input w-56">
                      {IMPORT_TARGETS.map((t) => (
                        <option key={t} value={t}>{IMPORT_TARGET_LABELS[t]}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {problem && <p className="field-error border-t border-slate-200 px-5 py-3 text-sm" role="alert">{problem}</p>}
      </section>

      <section className="card p-5">
        <h2 className="font-semibold text-slate-900">2. Add to a list <span className="text-sm font-normal text-slate-500">(optional)</span></h2>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <select aria-label="List option" value={listMode} onChange={(e) => { setListMode(e.target.value as typeof listMode); setReport(null) }} className="field-input w-56">
            <option value="none">Don’t add to a list</option>
            <option value="existing" disabled={lists.length === 0}>Add to an existing list</option>
            <option value="new">Create a new list</option>
          </select>
          {listMode === 'existing' && (
            <select aria-label="Existing list" value={listId} onChange={(e) => setListId(e.target.value)} className="field-input w-64">
              <option value="">Choose a list…</option>
              {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          )}
          {listMode === 'new' && (
            <input aria-label="New list name" value={newListName} onChange={(e) => setNewListName(e.target.value)} placeholder="New list name" maxLength={150} className="field-input w-64" />
          )}
        </div>
        {listMode !== 'none' && <p className="mt-2 text-xs text-slate-500">Every contact in the file joins the list — new ones, and ones that already existed. Suppressed and invalid rows do not.</p>}
        {listProblem && <p className="field-error mt-2">{listProblem}</p>}
      </section>

      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-slate-900">3. Dry-run preview</h2>
            <p className="mt-1 text-sm text-slate-600">Reads the whole file and shows what would happen. Nothing is written.</p>
          </div>
          <button type="button" className="btn-primary" disabled={blocked || busy !== null} onClick={preview}>
            {busy === 'preview' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
            {report ? 'Re-run preview' : 'Preview import'}
          </button>
        </div>

        {report && (
          <div className="mt-5 space-y-5">
            <ImportCounts counts={report.counts} total={report.totalRows} newWithoutEmail={report.newWithoutEmail} />

            {report.problems.length > 0 && (
              <div>
                <h3 className="text-sm font-medium text-slate-900">Invalid rows{report.counts.invalid > report.problems.length && ` (first ${report.problems.length} of ${report.counts.invalid.toLocaleString()})`}</h3>
                <ul className="mt-1 text-sm text-slate-600">
                  {report.problems.map((p) => (
                    <li key={p.rowNumber}>Row {p.rowNumber}: {p.reason}{p.value && <> — <span className="font-mono text-xs">{p.value}</span></>}</li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <h3 className="text-sm font-medium text-slate-900">First {report.sample.length} rows, as they would be stored</h3>
              <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 uppercase">
                    <tr>
                      <th className="px-3 py-2 font-medium">Row</th>
                      <th className="px-3 py-2 font-medium">Result</th>
                      {CONTACT_FIELD_KEYS.map((k) => <th key={k} className="px-3 py-2 font-medium">{k}</th>)}
                      <th className="px-3 py-2 font-medium">customFields</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.sample.map((r) => (
                      <tr key={r.rowNumber} className="align-top">
                        <td className="px-3 py-2 text-slate-500">{r.rowNumber}</td>
                        <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 font-medium whitespace-nowrap ${KIND_BADGE[r.kind]}`}>{ROW_KIND_LABELS[r.kind]}</span></td>
                        {CONTACT_FIELD_KEYS.map((k) => (
                          <td key={k} className="max-w-48 truncate px-3 py-2 text-slate-800" title={r.stored[k] ?? undefined}>{r.stored[k] ?? <span className="text-slate-300">null</span>}</td>
                        ))}
                        <td className="max-w-64 truncate px-3 py-2 font-mono text-slate-600" title={r.stored.customFields ? JSON.stringify(r.stored.customFields) : undefined}>
                          {r.stored.customFields ? JSON.stringify(r.stored.customFields) : <span className="text-slate-300">null</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 p-4">
              <p className="text-sm text-slate-700">
                This will create <strong>{report.counts.new.toLocaleString()}</strong> contacts
                {listMode !== 'none' && <> and add <strong>{(report.counts.new + report.counts.existing).toLocaleString()}</strong> to the list</>}. You can undo the import afterwards.
              </p>
              <button type="button" className="btn-primary shrink-0" disabled={busy !== null} onClick={commit}>
                {busy === 'commit' && <Loader2 className="h-4 w-4 animate-spin" />}
                {busy === 'commit' ? 'Importing…' : `Import ${report.counts.new.toLocaleString()} contacts`}
              </button>
            </div>
          </div>
        )}
      </section>

      <div className="flex items-center justify-between">
        <Link href="/import" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
          <ArrowLeft className="h-4 w-4" />
          Back to imports
        </Link>
        <button type="button" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-red-600" disabled={busy !== null} onClick={discard}>
          <Trash2 className="h-4 w-4" />
          Discard this upload
        </button>
      </div>
    </div>
  )
}

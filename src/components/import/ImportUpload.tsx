'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { FileSpreadsheet, Loader2, Upload } from 'lucide-react'

export function ImportUpload() {
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function send(file: File) {
    setError(null)
    if (!/\.(csv|xlsx)$/i.test(file.name)) {
      setError('Only .csv and .xlsx files can be imported.')
      return
    }
    setBusy(true)
    try {
      const form = new FormData()
      form.set('file', file)
      const res = await fetch('/api/import/upload', { method: 'POST', body: form })
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string }
      if (!res.ok || !data.id) {
        setError(data.error ?? 'Upload failed')
        return
      }
      toast.success('File uploaded — now map its columns')
      router.push(`/import/${data.id}`)
    } catch {
      setError('Upload failed — check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          const f = e.dataTransfer.files[0]
          if (f) void send(f)
        }}
        className={`card flex flex-col items-center gap-3 border-2 border-dashed px-6 py-14 text-center ${over ? 'border-indigo-500 bg-indigo-50/40' : 'border-slate-300'}`}
      >
        {busy ? <Loader2 className="h-8 w-8 animate-spin text-indigo-600" /> : <FileSpreadsheet className="h-8 w-8 text-slate-400" />}
        <p className="text-sm text-slate-700">{busy ? 'Uploading and reading the header row…' : 'Drop a CSV or XLSX file here'}</p>
        {!busy && (
          <button type="button" className="btn-primary" onClick={() => input.current?.click()}>
            <Upload className="h-4 w-4" />
            Choose a file
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          aria-label="Contact file"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void send(f)
            e.target.value = ''
          }}
        />
        <p className="text-xs text-slate-500">First row must be the column headers. Up to 15 MB; the first sheet of an .xlsx is used.</p>
      </div>
      {error && <p className="field-error mt-3 text-sm" role="alert">{error}</p>}
    </div>
  )
}

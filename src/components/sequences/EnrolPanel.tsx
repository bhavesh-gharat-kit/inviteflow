'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Loader2, UserPlus } from 'lucide-react'
import { api } from '@/lib/client-api'

interface EnrolResult {
  candidates: number
  enrolled: number
  alreadyEnrolled: number
  skippedSuppressed: number
  skippedNoEmail: number
}

export function EnrolPanel({ sequenceId, lists }: { sequenceId: string; lists: { id: string; name: string; memberCount: number }[] }) {
  const router = useRouter()
  const [listId, setListId] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<EnrolResult | null>(null)

  async function enrol() {
    setBusy(true)
    try {
      const res = await api<{ result: EnrolResult }>(`/api/sequences/${sequenceId}/enrol`, 'POST', { listId })
      setResult(res.result)
      toast.success(`${res.result.enrolled} enrolled`)
      router.refresh()
    } catch {
      /* toasted */
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card space-y-3 p-5">
      <h2 className="text-sm font-semibold text-slate-900">Enrol a list</h2>
      <p className="text-xs text-slate-500">
        Adds every member who can be mailed. Suppressed contacts and anyone already enrolled (in any state) are left out — a contact is never in a sequence twice.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <label htmlFor="enrol-list" className="field-label">List</label>
          <select id="enrol-list" className="field-input" value={listId} onChange={(e) => setListId(e.target.value)}>
            <option value="">Choose…</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>{l.name} ({l.memberCount.toLocaleString('en-IN')})</option>
            ))}
          </select>
        </div>
        <button type="button" className="btn-primary" disabled={!listId || busy} onClick={enrol}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
          Enrol
        </button>
      </div>
      {result && (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          {result.enrolled} enrolled · {result.alreadyEnrolled} already enrolled · {result.skippedSuppressed} suppressed · {result.skippedNoEmail} without an address
        </p>
      )}
    </div>
  )
}

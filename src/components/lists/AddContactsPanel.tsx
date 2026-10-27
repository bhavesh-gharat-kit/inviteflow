'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Loader2, Plus, Search } from 'lucide-react'
import { api } from '@/lib/client-api'

interface Hit {
  id: string
  email: string | null
  name: string | null
  organisation: string | null
  city: string | null
  state: string | null
}

/** Search contacts and add them to this list one click at a time. */
export function AddContactsPanel({ listId }: { listId: string }) {
  const router = useRouter()
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [loading, setLoading] = useState(false)
  const [adding, setAdding] = useState<string | null>(null)
  const [added, setAdded] = useState<Set<string>>(new Set())

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = useRef('')

  // Debounced search, driven by the input's onChange rather than an effect.
  function onSearch(value: string) {
    setQ(value)
    clearTimeout(timer.current)
    const term = value.trim()
    latest.current = term
    if (term.length < 2) {
      setHits([])
      setLoading(false)
      return
    }
    setLoading(true)
    timer.current = setTimeout(async () => {
      try {
        const res = await api<{ contacts: Hit[] }>(`/api/contacts?q=${encodeURIComponent(term)}`, 'GET', undefined, { quiet: true })
        if (latest.current === term) setHits(res.contacts.slice(0, 8)) // ignore out-of-date responses
      } catch {
        if (latest.current === term) setHits([])
      } finally {
        if (latest.current === term) setLoading(false)
      }
    }, 250)
  }

  async function add(id: string) {
    setAdding(id)
    try {
      const res = await api<{ added: number }>(`/api/lists/${listId}/members`, 'POST', { contactIds: [id] })
      setAdded((s) => new Set(s).add(id))
      if (res.added === 0) toast('Already in this list')
      router.refresh()
    } finally {
      setAdding(null)
    }
  }

  return (
    <div className="card p-4">
      <label htmlFor="add-contacts" className="field-label">Add contacts</label>
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
        <input id="add-contacts" value={q} onChange={(e) => onSearch(e.target.value)} placeholder="Search by email, name or organisation…" className="field-input pl-9" autoComplete="off" />
        {loading && <Loader2 className="absolute top-2.5 right-3 h-4 w-4 animate-spin text-slate-400" />}
      </div>
      {hits.length > 0 && (
        <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
          {hits.map((h) => (
            <li key={h.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="truncate font-medium text-slate-900">{h.organisation ?? h.name ?? h.email}</p>
                <p className="truncate text-xs text-slate-500">{[h.email, h.city, h.state].filter(Boolean).join(' · ')}</p>
              </div>
              <button type="button" className="btn-secondary px-3 py-1 text-xs" disabled={adding === h.id || added.has(h.id)} onClick={() => add(h.id)}>
                {added.has(h.id) ? 'Added' : <><Plus className="h-3 w-3" />Add</>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.trim().length >= 2 && !loading && hits.length === 0 && <p className="mt-2 text-sm text-slate-500">No contacts found.</p>}
      <p className="mt-3 text-xs text-slate-500">To add many at once, filter the Contacts screen and use “Add all to list”, or import straight into this list.</p>
    </div>
  )
}

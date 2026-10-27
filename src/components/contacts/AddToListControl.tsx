'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Loader2, ListPlus } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'
import type { ContactFilter } from '@/lib/validation/contacts'

/**
 * Pick a list and add either one contact (`contactId`) or every contact the
 * current filter matches (`filter`, with `matchCount` shown in the confirmation).
 */
export function AddToListControl({
  lists,
  contactId,
  filter,
  matchCount,
}: {
  lists: { id: string; name: string }[]
  contactId?: string
  filter?: ContactFilter
  matchCount?: number
}) {
  const router = useRouter()
  const [listId, setListId] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const target = lists.find((l) => l.id === listId)

  async function add() {
    const res = await api<{ added: number }>(`/api/lists/${listId}/members`, 'POST', contactId ? { contactIds: [contactId] } : { filter })
    toast.success(res.added === 0 ? 'Already in that list' : `Added ${res.added.toLocaleString()} to “${target?.name}”`)
    router.refresh()
  }

  return (
    <div className="flex items-center gap-2">
      <select aria-label="List" value={listId} onChange={(e) => setListId(e.target.value)} className="field-input w-48">
        <option value="">{contactId ? 'Add to list…' : 'Add all to list…'}</option>
        {lists.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="btn-secondary"
        disabled={!listId || busy}
        onClick={async () => {
          if (contactId) {
            setBusy(true)
            try {
              await add()
            } finally {
              setBusy(false)
            }
          } else setConfirming(true)
        }}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListPlus className="h-4 w-4" />}
        Add
      </button>
      <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} title="Add to list" confirmLabel="Add contacts" onConfirm={add}>
        <p>
          Add all <strong className="text-slate-900">{matchCount?.toLocaleString()}</strong> contacts matching the current filters to{' '}
          <strong className="text-slate-900">{target?.name}</strong>? Contacts already in it are skipped.
        </p>
      </ConfirmDialog>
    </div>
  )
}

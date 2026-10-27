'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Loader2, X } from 'lucide-react'
import { api } from '@/lib/client-api'

export function RemoveMemberButton({ listId, contactId, label }: { listId: string; contactId: string; label: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      title="Remove from list"
      aria-label={`Remove ${label} from list`}
      disabled={busy}
      className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-red-600"
      onClick={async () => {
        setBusy(true)
        try {
          await api(`/api/lists/${listId}/members`, 'DELETE', { contactIds: [contactId] })
          toast.success('Removed from list')
          router.refresh()
        } finally {
          setBusy(false)
        }
      }}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
    </button>
  )
}

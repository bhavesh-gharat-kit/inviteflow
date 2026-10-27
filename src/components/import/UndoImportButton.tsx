'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Undo2 } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'

export function UndoImportButton({ id, filename, compact }: { id: string; filename: string; compact?: boolean }) {
  const router = useRouter()
  const [counts, setCounts] = useState<{ contacts: number; memberships: number; listName: string | null } | null>(null)
  const [loading, setLoading] = useState(false)

  return (
    <>
      <button
        type="button"
        className={compact ? 'btn-secondary px-3 py-1.5 text-xs' : 'btn-secondary'}
        disabled={loading}
        onClick={async () => {
          setLoading(true)
          try {
            setCounts(await api<{ contacts: number; memberships: number; listName: string | null }>(`/api/import/${id}/undo`, 'GET'))
          } finally {
            setLoading(false)
          }
        }}
      >
        <Undo2 className="h-3.5 w-3.5" />
        Undo
      </button>
      <ConfirmDialog
        open={counts !== null}
        onClose={() => setCounts(null)}
        title="Undo this import"
        confirmLabel={`Delete ${counts?.contacts.toLocaleString() ?? 0} contacts`}
        danger
        onConfirm={async () => {
          const res = await api<{ contactsDeleted: number; membershipsRemoved: number }>(`/api/import/${id}/undo`, 'POST')
          toast.success(`Undone — ${res.contactsDeleted.toLocaleString()} contacts deleted`)
          router.refresh()
        }}
      >
        <p>
          <strong className="text-slate-900">{filename}</strong>
        </p>
        <p>
          This deletes the <strong className="text-slate-900">{counts?.contacts.toLocaleString()}</strong> contacts this import created
          {counts && counts.memberships > 0 && (
            <>
              {' '}
              and removes the <strong className="text-slate-900">{counts.memberships.toLocaleString()}</strong> list memberships it added
            </>
          )}
          .
          {counts?.listName && (
            <>
              {' '}
              The list <strong className="text-slate-900">{counts.listName}</strong>, which this import created, is deleted too if it is still empty.
            </>
          )}
        </p>
        <p>Contacts and list memberships that existed before the import are not touched. Any edits made to the imported contacts since are lost.</p>
      </ConfirmDialog>
    </>
  )
}

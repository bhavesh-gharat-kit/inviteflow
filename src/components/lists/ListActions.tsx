'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Copy, Download, Pencil, Trash2 } from 'lucide-react'
import { ListFormModal } from '@/components/lists/ListFormModal'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'

interface Props {
  list: { id: string; name: string; description: string | null; memberCount: number }
  canWrite: boolean
  /** After deleting, leave the page (detail view) instead of just refreshing (table). */
  redirectAfterDelete?: boolean
  labels?: boolean
}

/** Export / duplicate / edit / delete for one list — icon buttons in the table, labelled buttons on the detail page. */
export function ListActions({ list, canWrite, redirectAfterDelete, labels }: Props) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [duplicating, setDuplicating] = useState(false)

  const btn = labels
    ? 'btn-secondary'
    : 'rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40'
  const icon = 'h-4 w-4'
  const text = (s: string) => (labels ? s : null)

  return (
    <>
      <div className={labels ? 'flex flex-wrap gap-2' : 'flex justify-end gap-1'}>
        <a href={`/api/contacts/export?list=${list.id}`} className={btn} title="Export CSV" aria-label={`Export ${list.name}`}>
          <Download className={icon} />
          {text('Export CSV')}
        </a>
        {canWrite && (
          <>
            <button type="button" className={btn} title="Duplicate" aria-label={`Duplicate ${list.name}`} disabled={duplicating} onClick={async () => {
              setDuplicating(true)
              try {
                const res = await api<{ list: { id: string; name: string }; members: number }>(`/api/lists/${list.id}/duplicate`, 'POST')
                toast.success(`Created “${res.list.name}” with ${res.members.toLocaleString()} members`)
                router.refresh()
              } finally {
                setDuplicating(false)
              }
            }}>
              <Copy className={icon} />
              {text('Duplicate')}
            </button>
            <button type="button" className={btn} title="Edit" aria-label={`Edit ${list.name}`} onClick={() => setEditing(true)}>
              <Pencil className={icon} />
              {text('Edit')}
            </button>
            <button type="button" className={btn} title="Delete" aria-label={`Delete ${list.name}`} onClick={() => setDeleting(true)}>
              <Trash2 className={icon} />
              {text('Delete')}
            </button>
          </>
        )}
      </div>

      <ListFormModal open={editing} onClose={() => setEditing(false)} list={list} />
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Delete list"
        confirmLabel="Delete list"
        danger
        onConfirm={async () => {
          await api(`/api/lists/${list.id}`, 'DELETE')
          toast.success('List deleted')
          if (redirectAfterDelete) router.push('/lists')
          router.refresh()
        }}
      >
        <p>
          <strong className="text-slate-900">{list.name}</strong> and its {list.memberCount.toLocaleString()} memberships will be removed. The contacts themselves are not deleted.
        </p>
      </ConfirmDialog>
    </>
  )
}

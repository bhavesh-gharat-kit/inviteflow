'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Eye, Pencil, Trash2 } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'

export function EventRowActions({ id, name, canWrite }: { id: string; name: string; canWrite: boolean }) {
  const router = useRouter()
  const [deleting, setDeleting] = useState(false)
  const btn = 'rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40'

  return (
    <>
      <div className="flex justify-end gap-1">
        <Link href={`/events/${id}`} className={btn} title="Open" aria-label={`Open ${name}`}>
          <Eye className="h-4 w-4" />
        </Link>
        {canWrite && (
          <>
            <Link href={`/events/${id}/edit`} className={btn} title="Edit" aria-label={`Edit ${name}`}>
              <Pencil className="h-4 w-4" />
            </Link>
            <button type="button" className={btn} title="Delete" aria-label={`Delete ${name}`} onClick={() => setDeleting(true)}>
              <Trash2 className="h-4 w-4" />
            </button>
          </>
        )}
      </div>
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Delete event"
        confirmLabel="Delete event"
        danger
        onConfirm={async () => {
          await api(`/api/events/${id}`, 'DELETE')
          toast.success('Event deleted')
          router.refresh()
        }}
      >
        <p>
          <strong className="text-slate-900">{name}</strong> will be permanently deleted.
        </p>
        <p>
          An event that has invitations or campaigns pointing at it is refused — deleting it would void every RSVP
          link already in someone&rsquo;s inbox.
        </p>
      </ConfirmDialog>
    </>
  )
}

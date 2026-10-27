'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Copy, Pencil, Trash2 } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'

export function TemplateRowActions({ id, name, canWrite }: { id: string; name: string; canWrite: boolean }) {
  const router = useRouter()
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const btn = 'rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40'

  return (
    <>
      <div className="flex justify-end gap-1">
        <Link href={`/templates/${id}`} className={btn} title={canWrite ? 'Edit' : 'Open'} aria-label={`${canWrite ? 'Edit' : 'Open'} ${name}`}>
          <Pencil className="h-4 w-4" />
        </Link>
        {canWrite && (
          <>
            <button
              type="button"
              className={btn}
              title="Duplicate"
              aria-label={`Duplicate ${name}`}
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  const res = await api<{ template: { name: string } }>(`/api/templates/${id}/duplicate`, 'POST')
                  toast.success(`Created “${res.template.name}”`)
                  router.refresh()
                } finally {
                  setBusy(false)
                }
              }}
            >
              <Copy className="h-4 w-4" />
            </button>
            <button type="button" className={btn} title="Delete" aria-label={`Delete ${name}`} onClick={() => setDeleting(true)}>
              <Trash2 className="h-4 w-4" />
            </button>
          </>
        )}
      </div>
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Delete template"
        confirmLabel="Delete template"
        danger
        onConfirm={async () => {
          await api(`/api/templates/${id}`, 'DELETE')
          toast.success('Template deleted')
          router.refresh()
        }}
      >
        <p>
          <strong className="text-slate-900">{name}</strong> will be permanently deleted. A template that a campaign uses cannot be deleted.
        </p>
      </ConfirmDialog>
    </>
  )
}

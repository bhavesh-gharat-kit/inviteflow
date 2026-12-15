'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Eye, Pencil, Trash2 } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'
import type { CampaignStatusValue } from '@/lib/validation/campaigns'

export function WaCampaignRowActions({
  id,
  name,
  status,
  canWrite,
}: {
  id: string
  name: string
  status: CampaignStatusValue
  canWrite: boolean
}) {
  const router = useRouter()
  const [deleting, setDeleting] = useState(false)
  const btn = 'rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40'
  const isDraft = status === 'DRAFT'

  return (
    <>
      <div className="flex justify-end gap-1">
        <Link href={`/whatsapp/${id}`} className={btn} title="Open" aria-label={`Open ${name}`}>
          <Eye className="h-4 w-4" />
        </Link>
        {canWrite && isDraft && (
          <Link href={`/whatsapp/${id}/edit`} className={btn} title="Edit draft" aria-label={`Edit ${name}`}>
            <Pencil className="h-4 w-4" />
          </Link>
        )}
        {canWrite && status !== 'SENDING' && (
          <button type="button" className={btn} title="Delete" aria-label={`Delete ${name}`} onClick={() => setDeleting(true)}>
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Delete campaign"
        confirmLabel="Delete campaign"
        danger
        onConfirm={async () => {
          await api(`/api/wa/campaigns/${id}`, 'DELETE')
          toast.success('Campaign deleted')
          router.refresh()
        }}
      >
        <p>
          <strong className="text-slate-900">{name}</strong> and its queue rows will be permanently deleted.
        </p>
        {!isDraft && (
          <p className="text-amber-700">
            This campaign has already been launched — deleting it also deletes the record of what was sent to whom, and
            the delivery receipts that are still arriving.
          </p>
        )}
      </ConfirmDialog>
    </>
  )
}

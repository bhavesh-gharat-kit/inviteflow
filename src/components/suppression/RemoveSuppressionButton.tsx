'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Trash2 } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'

export function RemoveSuppressionButton({ id, email, reason }: { id: string; email: string; reason: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        title="Remove from suppression list"
        aria-label={`Remove ${email} from the suppression list`}
        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-red-600"
        onClick={() => setOpen(true)}
      >
        <Trash2 className="h-4 w-4" />
      </button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Remove suppression"
        confirmLabel="Remove suppression"
        danger
        onConfirm={async () => {
          await api(`/api/suppressions/${id}`, 'DELETE')
          toast.success('Suppression removed')
          router.refresh()
        }}
      >
        <p>
          <strong className="text-slate-900">{email}</strong> will be mailable and importable again.
        </p>
        {reason === 'UNSUBSCRIBED' || reason === 'COMPLAINED' ? (
          <p className="font-medium text-red-700">
            This address {reason === 'COMPLAINED' ? 'reported a previous email as spam' : 'unsubscribed'}. Only remove it if you have their fresh consent.
          </p>
        ) : null}
        <p>The removal is recorded in the audit log.</p>
      </ConfirmDialog>
    </>
  )
}

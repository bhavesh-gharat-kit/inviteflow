'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Pause, Pencil, Play, Trash2 } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'

export function SequenceControls({ id, name, isActive, canWrite, canSend }: { id: string; name: string; isActive: boolean; canWrite: boolean; canSend: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [confirmOn, setConfirmOn] = useState(false)
  const [deleting, setDeleting] = useState(false)

  async function setActive(active: boolean) {
    setBusy(true)
    try {
      await api(`/api/sequences/${id}/active`, 'POST', { active })
      toast.success(active ? 'Sequence is on' : 'Sequence paused')
      router.refresh()
    } catch {
      /* toasted */
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-2">
        {canSend && (isActive ? (
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => setActive(false)}>
            <Pause className="h-4 w-4" />
            Pause
          </button>
        ) : (
          <button type="button" className="btn-primary" disabled={busy} onClick={() => setConfirmOn(true)}>
            <Play className="h-4 w-4" />
            Switch on
          </button>
        ))}
        {canWrite && !isActive && (
          <>
            <Link href={`/sequences/${id}/edit`} className="btn-secondary">
              <Pencil className="h-4 w-4" />
              Edit
            </Link>
            <button type="button" className="rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-red-600" aria-label="Delete sequence" onClick={() => setDeleting(true)}>
              <Trash2 className="h-4 w-4" />
            </button>
          </>
        )}
      </div>
      <ConfirmDialog open={confirmOn} onClose={() => setConfirmOn(false)} title="Switch on this sequence" confirmLabel="Switch on" onConfirm={() => setActive(true)}>
        <p>
          <strong className="text-slate-900">{name}</strong> will start queueing follow-ups for everyone enrolled whose step is due. They are
          sent by the normal sender, so quiet hours and the throttle still apply, and anyone who unsubscribes or responds is dropped.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Delete sequence"
        confirmLabel="Delete sequence"
        danger
        onConfirm={async () => {
          await api(`/api/sequences/${id}`, 'DELETE')
          toast.success('Sequence deleted')
          router.push('/sequences')
          router.refresh()
        }}
      >
        <p><strong className="text-slate-900">{name}</strong> and its enrolments will be deleted. Mail already queued or sent is not affected.</p>
      </ConfirmDialog>
    </>
  )
}

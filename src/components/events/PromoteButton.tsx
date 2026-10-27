'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { ArrowUpCircle } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'

/**
 * Move one invitee off the waitlist.
 *
 * `full` only decides the wording — the capacity check that matters is on the
 * server, inside the same transaction and the same event-row lock the public
 * submit path takes, so this cannot be used to oversubscribe by clicking fast.
 */
export function PromoteButton({
  eventId,
  invitationId,
  who,
  full,
}: {
  eventId: string
  invitationId: string
  who: string
  full: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Move off the waitlist"
        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
      >
        <ArrowUpCircle className="h-3.5 w-3.5" />
        Promote
      </button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Move off the waitlist"
        confirmLabel="Accept them"
        onConfirm={async () => {
          await api(`/api/events/${eventId}/invitations/${invitationId}`, 'POST', { action: 'promote' })
          toast.success('Moved to accepted')
          router.refresh()
        }}
      >
        <p>
          <strong className="text-slate-900">{who}</strong> will be marked as accepted.
        </p>
        {full ? (
          <p className="text-amber-700">
            The event is already at capacity, so this will be refused unless you raise the capacity first.
          </p>
        ) : (
          <p>They are not emailed automatically — let them know yourself.</p>
        )}
      </ConfirmDialog>
    </>
  )
}

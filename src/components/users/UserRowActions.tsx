'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { KeyRound, Loader2, Pencil, Trash2, Unlock, UserCheck, UserX, type LucideIcon } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { UserFormModal, type EditableUser } from '@/components/users/UserFormModal'
import type { UserAction } from '@/lib/validation/users'

interface Props {
  user: EditableUser & { status: 'ACTIVE' | 'INACTIVE' | 'LOCKED' }
  isSelf: boolean
}

type Confirming = UserAction | 'delete' | null

const COPY: Record<NonNullable<Confirming>, { title: string; body: string; button: string; danger?: boolean }> = {
  deactivate: {
    title: 'Deactivate account',
    body: 'They will be signed out on their next request and cannot sign in until reactivated.',
    button: 'Deactivate',
    danger: true,
  },
  reactivate: { title: 'Reactivate account', body: 'They will be able to sign in again.', button: 'Reactivate' },
  unlock: { title: 'Unlock account', body: 'Clears the failed-attempt lockout so they can sign in now.', button: 'Unlock' },
  'reset-password': {
    title: 'Reset password',
    body: 'Their current password stops working. A new temporary password is generated and emailed to them.',
    button: 'Reset and email',
  },
  delete: {
    title: 'Delete account',
    body: 'This permanently removes the account. Their past audit-log entries are kept. Consider deactivating instead.',
    button: 'Delete permanently',
    danger: true,
  },
}

export function UserRowActions({ user, isSelf }: Props) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState<Confirming>(null)
  const [busy, setBusy] = useState(false)

  async function run(kind: NonNullable<Confirming>) {
    setBusy(true)
    try {
      const res = await fetch(kind === 'delete' ? `/api/users/${user.id}` : `/api/users/${user.id}/actions`, {
        method: kind === 'delete' ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: kind === 'delete' ? undefined : JSON.stringify({ action: kind }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; emailSent?: boolean; emailError?: string }
      if (!res.ok) {
        toast.error(data.error ?? 'Action failed')
        return
      }
      if (kind === 'reset-password') {
        if (data.emailSent) toast.success(`Password reset — new credentials emailed to ${user.email}`)
        else
          toast.error(
            `Password reset, but the email failed: ${(data.emailError ?? 'unknown error').replace(/\.$/, '')}. Fix SMTP and reset again to send credentials.`,
            { duration: 12_000 }
          )
      } else {
        toast.success('Done')
      }
      setConfirming(null)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  const own = 'You cannot do this to your own account'
  const buttons: { icon: LucideIcon; label: string; onClick: () => void; show: boolean; disabledReason?: string }[] = [
    { icon: Pencil, label: 'Edit', onClick: () => setEditing(true), show: true },
    { icon: Unlock, label: 'Unlock', onClick: () => setConfirming('unlock'), show: user.status === 'LOCKED' },
    {
      icon: KeyRound,
      label: 'Reset password',
      onClick: () => setConfirming('reset-password'),
      show: user.status !== 'INACTIVE',
      disabledReason: isSelf ? own : undefined,
    },
    {
      icon: UserX,
      label: 'Deactivate',
      onClick: () => setConfirming('deactivate'),
      show: user.status !== 'INACTIVE',
      disabledReason: isSelf ? own : undefined,
    },
    { icon: UserCheck, label: 'Reactivate', onClick: () => setConfirming('reactivate'), show: user.status === 'INACTIVE' },
    {
      icon: Trash2,
      label: 'Delete',
      onClick: () => setConfirming('delete'),
      show: true,
      disabledReason: isSelf ? own : undefined,
    },
  ]

  const copy = confirming ? COPY[confirming] : null

  return (
    <>
      <div className="flex justify-end gap-1">
        {buttons
          .filter((b) => b.show)
          .map(({ icon: Icon, label, onClick, disabledReason }) => (
            <button
              key={label}
              type="button"
              onClick={onClick}
              disabled={Boolean(disabledReason)}
              title={disabledReason ?? label}
              aria-label={`${label} ${user.email}`}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
            >
              <Icon className="h-4 w-4" />
            </button>
          ))}
      </div>

      <UserFormModal open={editing} onClose={() => setEditing(false)} user={user} isSelf={isSelf} />

      <Modal open={confirming !== null} onClose={() => setConfirming(null)} title={copy?.title ?? ''}>
        {confirming && copy && (
          <>
            <p className="text-sm text-slate-600">
              <strong className="text-slate-900">{user.name}</strong> ({user.email})
            </p>
            <p className="mt-2 text-sm text-slate-600">{copy.body}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setConfirming(null)}>
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                className={copy.danger ? 'btn-danger' : 'btn-primary'}
                onClick={() => run(confirming)}
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {copy.button}
              </button>
            </div>
          </>
        )}
      </Modal>
    </>
  )
}

'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Ban, Pencil, Trash2 } from 'lucide-react'
import { ContactFormModal, type EditableContact } from '@/components/contacts/ContactFormModal'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'

export function ContactDetailActions({ contact, canSuppress }: { contact: EditableContact; canSuppress: boolean }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [suppressing, setSuppressing] = useState(false)

  return (
    <>
      <div className="flex gap-2">
        <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>
          <Pencil className="h-4 w-4" />
          Edit
        </button>
        {canSuppress && contact.email && (
          <button type="button" className="btn-secondary" onClick={() => setSuppressing(true)}>
            <Ban className="h-4 w-4" />
            Suppress
          </button>
        )}
        <button type="button" className="btn-secondary text-red-600" onClick={() => setDeleting(true)}>
          <Trash2 className="h-4 w-4" />
          Delete
        </button>
      </div>

      <ContactFormModal open={editing} onClose={() => setEditing(false)} contact={contact} />

      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Delete contact"
        confirmLabel="Delete contact"
        danger
        onConfirm={async () => {
          await api(`/api/contacts/${contact.id}`, 'DELETE')
          toast.success('Contact deleted')
          router.push('/contacts')
          router.refresh()
        }}
      >
        <p>
          This removes the contact and its list memberships. {contact.email && 'If the address is on the suppression list it stays there.'}
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={suppressing}
        onClose={() => setSuppressing(false)}
        title="Suppress this address"
        confirmLabel="Suppress"
        danger
        onConfirm={async () => {
          await api('/api/suppressions', 'POST', { emails: contact.email, reason: 'MANUAL', note: 'Added from contact page' })
          toast.success('Address suppressed — it will never be mailed or imported again')
          router.refresh()
        }}
      >
        <p>
          <strong className="text-slate-900">{contact.email}</strong> will be excluded from every future send, and skipped by imports. You can lift this from the Suppression screen.
        </p>
      </ConfirmDialog>
    </>
  )
}

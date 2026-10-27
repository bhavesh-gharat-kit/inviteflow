'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { ContactFormModal } from '@/components/contacts/ContactFormModal'

export function NewContactButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" />
        New contact
      </button>
      <ContactFormModal open={open} onClose={() => setOpen(false)} />
    </>
  )
}

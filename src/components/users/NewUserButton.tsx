'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { UserFormModal } from '@/components/users/UserFormModal'

export function NewUserButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" />
        New user
      </button>
      <UserFormModal open={open} onClose={() => setOpen(false)} />
    </>
  )
}

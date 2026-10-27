'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { ListFormModal } from '@/components/lists/ListFormModal'

export function NewListButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" />
        New list
      </button>
      <ListFormModal open={open} onClose={() => setOpen(false)} />
    </>
  )
}

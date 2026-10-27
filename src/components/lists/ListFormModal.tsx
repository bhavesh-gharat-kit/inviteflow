'use client'

import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import toast from 'react-hot-toast'
import { Loader2 } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { api } from '@/lib/client-api'
import { listInputSchema, type ListFormValues, type ListInput } from '@/lib/validation/lists'

interface Props {
  open: boolean
  onClose: () => void
  list?: { id: string; name: string; description: string | null }
}

export function ListFormModal({ open, onClose, list }: Props) {
  return (
    <Modal open={open} onClose={onClose} title={list ? 'Edit list' : 'New list'}>
      <ListForm list={list} onClose={onClose} />
    </Modal>
  )
}

function ListForm({ list, onClose }: Omit<Props, 'open'>) {
  const router = useRouter()
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ListFormValues, unknown, ListInput>({
    resolver: zodResolver(listInputSchema),
    defaultValues: { name: list?.name ?? '', description: list?.description ?? '' },
  })

  async function onSubmit(values: ListInput) {
    try {
      await api(list ? `/api/lists/${list.id}` : '/api/lists', list ? 'PATCH' : 'POST', values, { quiet: true })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save the list'
      if (/name/i.test(message)) setError('name', { message })
      else toast.error(message)
      return
    }
    toast.success(list ? 'List updated' : 'List created')
    onClose()
    router.refresh()
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      <div>
        <label htmlFor="list-name" className="field-label">Name</label>
        <input id="list-name" autoComplete="off" className="field-input" {...register('name')} />
        {errors.name && <p className="field-error">{errors.name.message}</p>}
      </div>
      <div>
        <label htmlFor="list-desc" className="field-label">Description <span className="font-normal text-slate-400">(optional)</span></label>
        <textarea id="list-desc" rows={3} className="field-input" {...register('description')} />
        {errors.description && <p className="field-error">{errors.description.message}</p>}
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button type="submit" disabled={isSubmitting} className="btn-primary">
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {list ? 'Save changes' : 'Create list'}
        </button>
      </div>
    </form>
  )
}

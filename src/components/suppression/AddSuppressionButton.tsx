'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import toast from 'react-hot-toast'
import { Ban, Loader2 } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { api } from '@/lib/client-api'
import { SUPPRESSION_REASONS, SUPPRESSION_REASON_LABELS, addSuppressionSchema, type AddSuppressionValues } from '@/lib/validation/lists'
import type { AddSuppressionResult } from '@/lib/sending/suppression'

export function AddSuppressionButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
        <Ban className="h-4 w-4" />
        Add addresses
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Suppress addresses">
        <AddForm onClose={() => setOpen(false)} />
      </Modal>
    </>
  )
}

function AddForm({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<AddSuppressionValues>({ defaultValues: { emails: '', reason: 'MANUAL', note: '' } })

  async function onSubmit(values: AddSuppressionValues) {
    const parsed = addSuppressionSchema.safeParse(values)
    if (!parsed.success) {
      setError('emails', { message: parsed.error.issues[0].message })
      return
    }
    try {
      const res = await api<AddSuppressionResult>('/api/suppressions', 'POST', parsed.data, { quiet: true })
      const parts = [`${res.added} added`]
      if (res.alreadySuppressed) parts.push(`${res.alreadySuppressed} already suppressed`)
      if (res.invalid.length) parts.push(`${res.invalid.length} not valid (${res.invalid.slice(0, 2).join(', ')}${res.invalid.length > 2 ? '…' : ''})`)
      toast.success(parts.join(' · '))
    } catch (err) {
      setError('emails', { message: err instanceof Error ? err.message : 'Could not add' })
      return
    }
    onClose()
    router.refresh()
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      <div>
        <label htmlFor="sup-emails" className="field-label">Email addresses</label>
        <textarea id="sup-emails" rows={4} placeholder="One per line, or separated by commas" className="field-input" {...register('emails')} />
        {errors.emails && <p className="field-error">{errors.emails.message}</p>}
      </div>
      <div>
        <label htmlFor="sup-reason" className="field-label">Reason</label>
        <select id="sup-reason" className="field-input" {...register('reason')}>
          {SUPPRESSION_REASONS.map((r) => (
            <option key={r} value={r}>{SUPPRESSION_REASON_LABELS[r]}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="sup-note" className="field-label">Note <span className="font-normal text-slate-400">(optional)</span></label>
        <input id="sup-note" className="field-input" placeholder="e.g. asked by phone not to be contacted" {...register('note')} />
        {errors.note && <p className="field-error">{errors.note.message}</p>}
      </div>
      <p className="text-xs text-slate-500">Suppressed addresses are never mailed, and imports skip them even if they appear in a file.</p>
      <div className="flex justify-end gap-2 pt-2">
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button type="submit" disabled={isSubmitting} className="btn-primary">
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          Suppress
        </button>
      </div>
    </form>
  )
}

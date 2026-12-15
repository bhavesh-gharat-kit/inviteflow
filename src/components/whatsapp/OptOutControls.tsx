'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import toast from 'react-hot-toast'
import { Loader2, Plus, Trash2 } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { api } from '@/lib/client-api'
import { waOptOutInputSchema, type WaOptOutInput } from '@/lib/validation/whatsapp'
import type { z } from 'zod'

/** The schema's INPUT side: the form submits blanks, zod fills the defaults. */
type FormValues = z.input<typeof waOptOutInputSchema>

export function AddOptOutButton() {
  const router = useRouter()
  const [open, setOpen] = useState(false)

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues, unknown, WaOptOutInput>({
    resolver: zodResolver(waOptOutInputSchema),
    defaultValues: { phone: '', reason: 'MANUAL', note: '' },
  })

  async function onSubmit(values: WaOptOutInput) {
    try {
      const res = await api<{ phone: string; created: boolean }>('/api/wa/opt-outs', 'POST', values, { quiet: true })
      toast.success(res.created ? `${res.phone} will not be messaged again` : `${res.phone} was already on the list`)
      reset()
      setOpen(false)
      router.refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not add the number'
      // The normalisation message is about the number, so it belongs on the field.
      if (/phone number|country code/i.test(message)) setError('phone', { message })
      else toast.error(message)
    }
  }

  return (
    <>
      <button type="button" className="btn-primary shrink-0" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" />
        Add a number
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="Add to the WhatsApp opt-out list">
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <div>
            <label htmlFor="phone" className="field-label">Phone number</label>
            <input id="phone" autoFocus className="field-input" placeholder="+91 98765 43210" {...register('phone')} />
            {errors.phone && <p className="field-error">{errors.phone.message}</p>}
            <p className="mt-1 text-xs text-slate-500">
              Any readable form. It is normalised to E.164 before it is stored, so it matches what a campaign is about
              to send to.
            </p>
          </div>

          <div>
            <label htmlFor="reason" className="field-label">Reason</label>
            <select id="reason" className="field-input" {...register('reason')}>
              <option value="MANUAL">Added by hand — asked us directly</option>
              <option value="UNDELIVERABLE">Not reachable on WhatsApp</option>
              <option value="IMPORT">From an existing do-not-contact list</option>
            </select>
            <p className="mt-1 text-xs text-slate-500">
              A reply of STOP is recorded automatically and cannot be chosen here.
            </p>
          </div>

          <div>
            <label htmlFor="note" className="field-label">Note (optional)</label>
            <input id="note" className="field-input" placeholder="Asked over the phone on 9 Dec" {...register('note')} />
            {errors.note && <p className="field-error">{errors.note.message}</p>}
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Cancel</button>
            <button type="submit" disabled={isSubmitting} className="btn-primary">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
              Add
            </button>
          </div>
        </form>
      </Modal>
    </>
  )
}

/**
 * Remove a number from the list.
 *
 * A STOP_REPLY row needs the `force` flag, and the dialog says why in plain
 * words rather than hiding it behind a generic "are you sure". Re-messaging
 * somebody who replied STOP is the one action in this module worth making
 * uncomfortable.
 */
export function RemoveOptOutButton({
  id,
  phone,
  reason,
}: {
  id: string
  phone: string
  reason: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const isStop = reason === 'STOP_REPLY'

  return (
    <>
      <button
        type="button"
        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        title="Remove from the opt-out list"
        aria-label={`Remove ${phone} from the opt-out list`}
        onClick={() => setOpen(true)}
      >
        <Trash2 className="h-4 w-4" />
      </button>

      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={isStop ? 'This person replied STOP' : 'Remove from the opt-out list'}
        confirmLabel={isStop ? 'Remove anyway' : 'Remove'}
        danger
        onConfirm={async () => {
          await api(`/api/wa/opt-outs/${id}${isStop ? '?force=true' : ''}`, 'DELETE')
          toast.success(`${phone} can be messaged again`)
          router.refresh()
        }}
      >
        {isStop ? (
          <>
            <p>
              <strong className="text-slate-900">{phone}</strong> asked to stop receiving messages. Removing this entry
              means future campaigns will message them again.
            </p>
            <p className="text-amber-700">
              Do this only if they have since asked to be put back. Messaging somebody after they replied STOP is what
              gets a number blocked and, with enough reports, the WhatsApp account suspended.
            </p>
          </>
        ) : (
          <p>
            <strong className="text-slate-900">{phone}</strong> will be eligible for future campaigns again.
          </p>
        )}
      </ConfirmDialog>
    </>
  )
}

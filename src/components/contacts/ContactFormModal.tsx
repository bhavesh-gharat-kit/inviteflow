'use client'

import { useRouter } from 'next/navigation'
import { useFieldArray, useForm } from 'react-hook-form'
import toast from 'react-hot-toast'
import { Loader2, Plus, X } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { api } from '@/lib/client-api'
import {
  CONTACT_FIELD_LABELS,
  CONTACT_STATUSES,
  contactInputSchema,
  type ContactFieldKey,
} from '@/lib/validation/contacts'

export interface EditableContact {
  id: string
  email: string | null
  name: string | null
  organisation: string | null
  phone: string | null
  city: string | null
  state: string | null
  type: string | null
  website: string | null
  source: string | null
  status: 'ACTIVE' | 'ARCHIVED'
  customFields: Record<string, string> | null
}

interface FormValues {
  email: string
  name: string
  organisation: string
  phone: string
  city: string
  state: string
  type: string
  website: string
  source: string
  status: 'ACTIVE' | 'ARCHIVED'
  custom: { key: string; value: string }[]
}

const TEXT_FIELDS: ContactFieldKey[] = ['email', 'name', 'organisation', 'phone', 'city', 'state', 'type', 'website', 'source']

interface Props {
  open: boolean
  onClose: () => void
  /** Present → edit; absent → create. */
  contact?: EditableContact
}

export function ContactFormModal({ open, onClose, contact }: Props) {
  return (
    <Modal open={open} onClose={onClose} title={contact ? 'Edit contact' : 'New contact'} wide>
      <ContactForm contact={contact} onClose={onClose} />
    </Modal>
  )
}

function ContactForm({ contact, onClose }: Omit<Props, 'open'>) {
  const router = useRouter()
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: {
      email: contact?.email ?? '',
      name: contact?.name ?? '',
      organisation: contact?.organisation ?? '',
      phone: contact?.phone ?? '',
      city: contact?.city ?? '',
      state: contact?.state ?? '',
      type: contact?.type ?? '',
      website: contact?.website ?? '',
      source: contact?.source ?? '',
      status: contact?.status ?? 'ACTIVE',
      custom: Object.entries(contact?.customFields ?? {}).map(([key, value]) => ({ key, value })),
    },
  })
  const custom = useFieldArray({ control, name: 'custom' })

  async function onSubmit({ custom: rows, ...values }: FormValues) {
    const payload = {
      ...values,
      customFields: Object.fromEntries(rows.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value])),
    }
    // Same schema the API route enforces, so the user sees the problem before a round trip.
    const parsed = contactInputSchema.safeParse(payload)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0]
        if (typeof field === 'string' && TEXT_FIELDS.includes(field as ContactFieldKey)) {
          setError(field as ContactFieldKey, { message: issue.message })
        } else toast.error(issue.message)
      }
      return
    }
    try {
      await api(contact ? `/api/contacts/${contact.id}` : '/api/contacts', contact ? 'PATCH' : 'POST', payload, { quiet: true })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save the contact'
      if (/email/i.test(message)) setError('email', { message })
      else toast.error(message)
      return
    }
    toast.success(contact ? 'Contact updated' : 'Contact created')
    onClose()
    router.refresh()
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        {TEXT_FIELDS.map((f) => (
          <div key={f} className={f === 'email' || f === 'website' ? 'sm:col-span-2' : undefined}>
            <label htmlFor={`c-${f}`} className="field-label">
              {CONTACT_FIELD_LABELS[f]}
            </label>
            <input
              id={`c-${f}`}
              type={f === 'email' ? 'email' : 'text'}
              autoComplete="off"
              className="field-input"
              {...register(f)}
            />
            {errors[f] && <p className="field-error">{errors[f]?.message}</p>}
          </div>
        ))}
        <div>
          <label htmlFor="c-status" className="field-label">
            Status
          </label>
          <select id="c-status" className="field-input" {...register('status')}>
            {CONTACT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.charAt(0) + s.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="field-label mb-0">Custom fields</span>
          <button type="button" className="text-xs font-medium text-indigo-600 hover:text-indigo-700" onClick={() => custom.append({ key: '', value: '' })}>
            <Plus className="mr-0.5 inline h-3 w-3" />
            Add field
          </button>
        </div>
        {custom.fields.length === 0 && <p className="text-xs text-slate-500">None. Anything extra you want to keep, e.g. “Team size”.</p>}
        <div className="space-y-2">
          {custom.fields.map((f, i) => (
            <div key={f.id} className="flex gap-2">
              <input aria-label="Field name" placeholder="Name" className="field-input w-2/5" {...register(`custom.${i}.key`)} />
              <input aria-label="Field value" placeholder="Value" className="field-input flex-1" {...register(`custom.${i}.value`)} />
              <button type="button" aria-label="Remove field" onClick={() => custom.remove(i)} className="text-slate-400 hover:text-slate-700">
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <button type="button" onClick={onClose} className="btn-secondary">
          Cancel
        </button>
        <button type="submit" disabled={isSubmitting} className="btn-primary">
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {contact ? 'Save changes' : 'Create contact'}
        </button>
      </div>
    </form>
  )
}

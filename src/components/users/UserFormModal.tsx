'use client'

import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import toast from 'react-hot-toast'
import { Loader2 } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { ROLE_OPTIONS, createUserSchema, type CreateUserInput } from '@/lib/validation/users'

export interface EditableUser {
  id: string
  email: string
  name: string
  role: CreateUserInput['role']
}

interface Props {
  open: boolean
  onClose: () => void
  /** Present → edit mode (email is read-only); absent → create. */
  user?: EditableUser
  /** Editing yourself: the role cannot be changed. */
  isSelf?: boolean
}

export function UserFormModal({ open, onClose, user, isSelf }: Props) {
  return (
    <Modal open={open} onClose={onClose} title={user ? 'Edit user' : 'New user'}>
      <UserForm user={user} isSelf={isSelf} onClose={onClose} />
    </Modal>
  )
}

function UserForm({ user, isSelf, onClose }: Omit<Props, 'open'>) {
  const router = useRouter()
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateUserInput>({
    resolver: zodResolver(createUserSchema),
    defaultValues: { email: user?.email ?? '', name: user?.name ?? '', role: user?.role ?? 'VIEWER' },
  })

  async function onSubmit(values: CreateUserInput) {
    const res = await fetch(user ? `/api/users/${user.id}` : '/api/users', {
      method: user ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(user ? { name: values.name, role: values.role } : values),
    })
    const data = (await res.json().catch(() => ({}))) as {
      error?: string
      emailSent?: boolean
      emailError?: string
    }

    if (!res.ok) {
      if (res.status === 409 && !user) setError('email', { message: data.error })
      else toast.error(data.error ?? 'Could not save the user')
      return
    }

    if (!user) {
      if (data.emailSent) toast.success(`Account created — credentials emailed to ${values.email}`)
      else
        toast.error(
          `Account created, but the credentials email failed: ${(data.emailError ?? 'unknown error').replace(/\.$/, '')}. Fix SMTP, then use "Reset password" to send them.`,
          { duration: 12_000 }
        )
    } else {
      toast.success('User updated')
    }
    onClose()
    router.refresh()
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      <div>
        <label htmlFor="user-email" className="field-label">
          Email
        </label>
        <input
          id="user-email"
          type="email"
          autoComplete="off"
          disabled={Boolean(user)}
          className="field-input"
          {...register('email')}
        />
        {errors.email && <p className="field-error">{errors.email.message}</p>}
      </div>

      <div>
        <label htmlFor="user-name" className="field-label">
          Name
        </label>
        <input id="user-name" type="text" autoComplete="off" className="field-input" {...register('name')} />
        {errors.name && <p className="field-error">{errors.name.message}</p>}
      </div>

      <div>
        <label htmlFor="user-role" className="field-label">
          Role
        </label>
        <select id="user-role" disabled={isSelf} className="field-input" {...register('role')}>
          {ROLE_OPTIONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label} — {r.help}
            </option>
          ))}
        </select>
        {isSelf && <p className="mt-1.5 text-xs text-slate-500">You cannot change your own role.</p>}
        {errors.role && <p className="field-error">{errors.role.message}</p>}
      </div>

      {!user && (
        <p className="text-xs text-slate-500">
          A temporary password is generated and emailed to them. They must change it on first sign-in.
        </p>
      )}

      <div className="flex justify-end gap-2 pt-2">
        <button type="button" onClick={onClose} className="btn-secondary">
          Cancel
        </button>
        <button type="submit" disabled={isSubmitting} className="btn-primary">
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {user ? 'Save changes' : 'Create account'}
        </button>
      </div>
    </form>
  )
}

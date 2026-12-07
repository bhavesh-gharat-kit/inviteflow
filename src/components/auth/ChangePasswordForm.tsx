'use client'

import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import toast from 'react-hot-toast'
import { Loader2 } from 'lucide-react'
import { PasswordInput } from '@/components/ui/PasswordInput'
import Link from 'next/link'
import { changePasswordSchema, type ChangePasswordInput, PASSWORD_MIN_LENGTH } from '@/lib/validation/auth'

export function ChangePasswordForm({ forced }: { forced: boolean }) {
  const router = useRouter()
  const { update } = useSession()

  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordInput>({ resolver: zodResolver(changePasswordSchema) })

  async function onSubmit(values: ChangePasswordInput) {
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values),
    })

    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      setError('currentPassword', { message: data.error ?? 'Could not change the password' })
      return
    }

    // Refresh the JWT so forcePasswordChange clears and the middleware stops
    // pinning this account to /change-password.
    await update()
    // Same reason as the login form: don't leave passwords in a hidden route.
    reset()
    toast.success('Password updated')
    router.push('/dashboard')
    router.refresh()
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="card space-y-4 p-6" noValidate>
      <div>
        <label htmlFor="currentPassword" className="field-label">
          {forced ? 'Temporary password' : 'Current password'}
        </label>
        <PasswordInput
          id="currentPassword"
          autoComplete="current-password"
          autoFocus
          className="field-input"
          {...register('currentPassword')}
        />
        {errors.currentPassword && <p className="field-error">{errors.currentPassword.message}</p>}
      </div>

      <div>
        <label htmlFor="newPassword" className="field-label">
          New password
        </label>
        <PasswordInput
          id="newPassword"
          autoComplete="new-password"
          className="field-input"
          {...register('newPassword')}
        />
        {errors.newPassword ? (
          <p className="field-error">{errors.newPassword.message}</p>
        ) : (
          <p className="mt-1.5 text-xs text-slate-500">
            At least {PASSWORD_MIN_LENGTH} characters, with a letter and a number.
          </p>
        )}
      </div>

      <div>
        <label htmlFor="confirmPassword" className="field-label">
          Confirm new password
        </label>
        <PasswordInput
          id="confirmPassword"
          autoComplete="new-password"
          className="field-input"
          {...register('confirmPassword')}
        />
        {errors.confirmPassword && <p className="field-error">{errors.confirmPassword.message}</p>}
      </div>

      <button type="submit" disabled={isSubmitting} className="btn-primary w-full">
        {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
        {isSubmitting ? 'Saving…' : 'Save password'}
      </button>

      {!forced && (
        <Link href="/dashboard" className="block text-center text-xs text-slate-500 hover:text-slate-700">
          Back to dashboard
        </Link>
      )}
    </form>
  )
}

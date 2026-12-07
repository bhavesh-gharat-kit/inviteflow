'use client'

import { useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { signIn } from 'next-auth/react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2, AlertCircle } from 'lucide-react'
import { PasswordInput } from '@/components/ui/PasswordInput'
import { safeCallbackPath } from '@/lib/callback-url'

const schema = z.object({
  email: z.string().min(1, 'Email is required').email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
})

type FormValues = z.infer<typeof schema>

// Maps the coded errors thrown by authorize() in lib/auth.ts. Anything else —
// including NextAuth's generic CredentialsSignin — falls back to the neutral
// message, which is what keeps a wrong password and an unknown email
// indistinguishable.
const ERROR_COPY: Record<string, string> = {
  ACCOUNT_LOCKED:
    'Too many failed attempts. This account is locked for a while — try again later or ask an admin to unlock it.',
  ACCOUNT_DISABLED: 'This account has been disabled. Contact an administrator.',
}

const GENERIC_ERROR = 'Incorrect email or password.'

export function LoginForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [formError, setFormError] = useState<string | null>(null)

  const {
    register,
    handleSubmit,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) })

  async function onSubmit(values: FormValues) {
    setFormError(null)

    const result = await signIn('credentials', {
      email: values.email,
      password: values.password,
      redirect: false,
    })

    if (!result || result.error) {
      setFormError(ERROR_COPY[result?.error ?? ''] ?? GENERIC_ERROR)
      return
    }

    // Next keeps recently visited routes mounted (hidden) for instant Back, so
    // without this the typed password would sit in this page's DOM for as long
    // as the tab stays open.
    resetField('password')

    // The middleware re-routes to /change-password when the account still owes
    // a password change, so pushing the intended destination is always safe.
    router.push(safeCallbackPath(searchParams.get('callbackUrl'), window.location.origin))
    router.refresh()
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="card space-y-4 p-6" noValidate>
      {formError && (
        <div className="flex gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      <div>
        <label htmlFor="email" className="field-label">
          Email
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          autoFocus
          className="field-input"
          placeholder="you@kumarinfotech.com"
          {...register('email')}
        />
        {errors.email && <p className="field-error">{errors.email.message}</p>}
      </div>

      <div>
        <label htmlFor="password" className="field-label">
          Password
        </label>
        <PasswordInput
          id="password"
          autoComplete="current-password"
          className="field-input"
          {...register('password')}
        />
        {errors.password && <p className="field-error">{errors.password.message}</p>}
      </div>

      <button type="submit" disabled={isSubmitting} className="btn-primary w-full">
        {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
        {isSubmitting ? 'Signing in…' : 'Sign in'}
      </button>

      <p className="text-center text-xs text-slate-500">
        Accounts are created by an administrator. There is no self sign-up.
      </p>
    </form>
  )
}

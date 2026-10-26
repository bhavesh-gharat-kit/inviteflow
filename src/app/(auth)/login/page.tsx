import { Suspense } from 'react'
import type { Metadata } from 'next'
import { Mails } from 'lucide-react'
import { LoginForm } from '@/components/auth/LoginForm'

export const metadata: Metadata = { title: 'Sign in — InviteFlow' }

export default function LoginPage() {
  return (
    <>
      <div className="mb-8 text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600">
          <Mails className="h-6 w-6 text-white" />
        </div>
        <h1 className="text-xl font-semibold text-slate-900">InviteFlow</h1>
        <p className="mt-1 text-sm text-slate-500">Sign in to continue</p>
      </div>
      {/* LoginForm reads ?callbackUrl via useSearchParams, which is only
          available at request time — so it streams in behind a boundary
          instead of blocking the prerender of this page's shell. */}
      <Suspense fallback={<div className="card h-72 animate-pulse bg-slate-50" />}>
        <LoginForm />
      </Suspense>
    </>
  )
}

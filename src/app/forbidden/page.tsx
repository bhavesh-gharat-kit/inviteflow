import Link from 'next/link'
import { ShieldX } from 'lucide-react'

export default function ForbiddenPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="card max-w-md p-8 text-center">
        <ShieldX className="mx-auto mb-4 h-10 w-10 text-red-600" />
        <h1 className="text-lg font-semibold text-slate-900">You don&apos;t have access to this</h1>
        <p className="mt-2 text-sm text-slate-600">
          This section is restricted to administrators. If you need access, ask an admin to change your role.
        </p>
        <Link href="/dashboard" className="btn-primary mt-6">
          Back to dashboard
        </Link>
      </div>
    </main>
  )
}

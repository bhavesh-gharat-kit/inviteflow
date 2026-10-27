import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { can, getSessionUser } from '@/lib/rbac'
import { ArrowLeft } from 'lucide-react'
import { ImportUpload } from '@/components/import/ImportUpload'

export const instant = false

export const metadata: Metadata = { title: 'New import — InviteFlow' }

export default async function NewImportPage() {
  // The proxy only knows the JWT; this checks the live role (same pattern as /users).
  const me = await getSessionUser()
  if (!me || !can(me.role, 'contacts.write')) redirect('/forbidden')

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/import" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" />
        All imports
      </Link>
      <div>
        <h1 className="text-xl font-semibold text-slate-900">New import</h1>
        <p className="mt-1 text-sm text-slate-600">Upload a file, map its columns, preview the result, then import. Nothing is written until you confirm.</p>
      </div>
      <ImportUpload />
    </div>
  )
}

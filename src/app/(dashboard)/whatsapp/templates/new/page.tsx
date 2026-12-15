import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { WaTemplateEditor } from '@/components/whatsapp/WaTemplateEditor'

export const instant = false

export const metadata: Metadata = { title: 'New WhatsApp template — InviteFlow' }

export default async function NewWaTemplatePage() {
  const me = await getSessionUser()
  if (!can(me?.role, 'whatsapp.write')) redirect('/forbidden')

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link href="/whatsapp/templates" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          WhatsApp templates
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">New WhatsApp template</h1>
        <p className="mt-1 text-sm text-slate-600">
          Saving keeps it here as a draft. Submitting sends it to Meta for review, which takes minutes to a day — and
          once Meta has it, the copy can no longer be edited.
        </p>
      </div>
      <WaTemplateEditor canSubmit={can(me?.role, 'whatsapp.send')} />
    </div>
  )
}

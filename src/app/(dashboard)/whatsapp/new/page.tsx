import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { waCampaignFormOptions } from '@/lib/whatsapp/form-options'
import { WaCampaignForm } from '@/components/whatsapp/WaCampaignForm'

export const instant = false

export const metadata: Metadata = { title: 'New WhatsApp campaign — InviteFlow' }

export default async function NewWaCampaignPage() {
  const me = await getSessionUser()
  if (!can(me?.role, 'whatsapp.write')) redirect('/forbidden')

  const { templates, lists, events } = await waCampaignFormOptions()

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link href="/whatsapp" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          WhatsApp campaigns
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">New WhatsApp campaign</h1>
        <p className="mt-1 text-sm text-slate-600">
          Saving creates a draft and opens the preview. Nothing is queued or sent until you confirm there.
        </p>
      </div>
      <WaCampaignForm templates={templates} lists={lists} events={events} />
    </div>
  )
}

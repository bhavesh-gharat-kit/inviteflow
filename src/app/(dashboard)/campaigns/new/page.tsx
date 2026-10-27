import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { campaignFormOptions } from '@/lib/campaigns/form-options'
import { CampaignForm } from '@/components/campaigns/CampaignForm'

export const instant = false

export const metadata: Metadata = { title: 'New campaign — InviteFlow' }

export default async function NewCampaignPage() {
  const me = await getSessionUser()
  // The proxy keeps a VIEWER out of /campaigns/new's sibling pages only by
  // permission, so the page itself checks too — the same pattern as /import.
  if (!can(me?.role, 'campaigns.write')) redirect('/forbidden')

  const { templates, lists, events, smtpDefaults } = await campaignFormOptions()

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link href="/campaigns" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          Campaigns
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">New campaign</h1>
        <p className="mt-1 text-sm text-slate-600">
          Saving creates a draft and opens the preview. Nothing is queued or sent until you confirm there.
        </p>
      </div>
      <CampaignForm templates={templates} lists={lists} events={events} smtpDefaults={smtpDefaults} />
    </div>
  )
}

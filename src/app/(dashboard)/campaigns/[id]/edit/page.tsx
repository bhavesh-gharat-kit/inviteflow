import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { getCampaign } from '@/lib/campaigns/service'
import { campaignFormOptions } from '@/lib/campaigns/form-options'
import { CampaignForm } from '@/components/campaigns/CampaignForm'

export const instant = false

export const metadata: Metadata = { title: 'Edit campaign — InviteFlow' }

export default async function EditCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getSessionUser()
  if (!can(me?.role, 'campaigns.write')) redirect('/forbidden')

  const { id } = await params
  const campaign = await getCampaign(id)
  if (!campaign) notFound()
  // Once messages are queued, the template and audience are part of the record
  // of what was sent — editing them would make that record a lie.
  if (campaign.status !== 'DRAFT') redirect(`/campaigns/${id}`)

  const { templates, lists, events, smtpDefaults } = await campaignFormOptions()
  const overrides = (campaign.throttleOverrides ?? {}) as { delayMs?: number; batchSize?: number }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link href={`/campaigns/${id}`} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          {campaign.name}
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">Edit draft</h1>
      </div>
      <CampaignForm
        templates={templates}
        lists={lists}
        events={events}
        smtpDefaults={smtpDefaults}
        campaign={{
          id: campaign.id,
          name: campaign.name,
          templateId: campaign.templateId,
          eventId: campaign.eventId,
          listIds: campaign.lists.map((l) => l.listId),
          attachments: campaign.attachments.map((a) => ({ id: a.id, name: a.name, size: a.size })),
          fromName: campaign.fromName,
          fromEmail: campaign.fromEmail,
          replyTo: campaign.replyTo,
          scheduledAt: campaign.scheduledAt?.toISOString() ?? null,
          delayMsOverride: overrides.delayMs ?? null,
          batchSizeOverride: overrides.batchSize ?? null,
        }}
      />
    </div>
  )
}

import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { getWaCampaign } from '@/lib/whatsapp/service'
import { waCampaignFormOptions } from '@/lib/whatsapp/form-options'
import { WaCampaignForm } from '@/components/whatsapp/WaCampaignForm'

export const instant = false

export const metadata: Metadata = { title: 'Edit WhatsApp campaign — InviteFlow' }

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v : '')) : []
}

export default async function EditWaCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getSessionUser()
  if (!can(me?.role, 'whatsapp.write')) redirect('/forbidden')

  const { id } = await params
  const campaign = await getWaCampaign(id)
  if (!campaign) notFound()

  // Only a draft is editable — everything else has rows in the queue, and
  // changing the template under them would make the record disagree with what
  // recipients got.
  if (campaign.status !== 'DRAFT') redirect(`/whatsapp/${id}`)

  const { templates, lists, events } = await waCampaignFormOptions()
  const overrides = (campaign.throttleOverrides ?? {}) as { delayMs?: number }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link href={`/whatsapp/${id}`} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          {campaign.name}
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">Edit campaign</h1>
      </div>
      <WaCampaignForm
        templates={templates}
        lists={lists}
        events={events}
        campaign={{
          id: campaign.id,
          name: campaign.name,
          templateId: campaign.templateId,
          eventId: campaign.eventId,
          listIds: campaign.lists.map((l) => l.listId),
          headerMediaUrl: campaign.headerMediaUrl,
          buttonParamMap: asStringArray(campaign.buttonParamMap),
          scheduledAt: campaign.scheduledAt?.toISOString() ?? null,
          delayMsOverride: overrides.delayMs ?? null,
        }}
      />
    </div>
  )
}

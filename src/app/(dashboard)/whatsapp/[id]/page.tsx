import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { format } from 'date-fns'
import { ArrowLeft, Eye, Pencil } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { getWaCampaign, waCampaignProgress } from '@/lib/whatsapp/service'
import { WA_CATEGORY_LABELS } from '@/lib/validation/whatsapp'
import { WaCampaignLive } from '@/components/whatsapp/WaCampaignLive'
import { WaTemplateStatusBadge } from '@/components/whatsapp/WaTemplateStatusBadge'

export const instant = false

export const metadata: Metadata = { title: 'WhatsApp campaign — InviteFlow' }

export default async function WaCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getSessionUser()
  const { id } = await params

  const campaign = await getWaCampaign(id)
  if (!campaign) notFound()

  const canWrite = can(me?.role, 'whatsapp.write')
  const isDraft = campaign.status === 'DRAFT'
  const progress = await waCampaignProgress(id)

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/whatsapp" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
            <ArrowLeft className="h-4 w-4" />
            WhatsApp campaigns
          </Link>
          <h1 className="mt-2 text-xl font-semibold text-slate-900">{campaign.name}</h1>
          <p className="mt-1 text-sm text-slate-600">
            Created {format(campaign.createdAt, 'd MMM yyyy, HH:mm')}
            {campaign.createdBy && ` by ${campaign.createdBy.name}`}
            {campaign.launchedBy && ` · launched by ${campaign.launchedBy.name}`}
          </p>
        </div>
        <div className="flex gap-2">
          {isDraft && (
            <Link href={`/whatsapp/${id}/preview`} className="btn-primary">
              <Eye className="h-4 w-4" />
              Review and send
            </Link>
          )}
          {canWrite && isDraft && (
            <Link href={`/whatsapp/${id}/edit`} className="btn-secondary">
              <Pencil className="h-4 w-4" />
              Edit
            </Link>
          )}
        </div>
      </div>

      {isDraft ? (
        <div className="card p-5 text-sm text-slate-600">
          This campaign is a draft — nothing is queued. Open <strong>Review and send</strong> to see who it would reach.
        </div>
      ) : (
        <WaCampaignLive
          initial={JSON.parse(JSON.stringify(progress))}
          canSend={can(me?.role, 'whatsapp.send')}
        />
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="card p-5">
          <h2 className="text-sm font-semibold text-slate-900">Template</h2>
          <div className="mt-2 flex items-center gap-2">
            <Link href={`/whatsapp/templates/${campaign.template.id}`} className="font-medium text-slate-800 hover:text-green-700">
              {campaign.template.name}
            </Link>
            <span className="text-xs text-slate-500">({campaign.template.language})</span>
            <WaTemplateStatusBadge status={campaign.template.status} />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {WA_CATEGORY_LABELS[campaign.template.category]}
            {campaign.template.syncedAt
              ? ` · last synced with Meta ${format(campaign.template.syncedAt, 'd MMM, HH:mm')}`
              : ' · never synced with Meta'}
          </p>
          <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm whitespace-pre-wrap text-slate-800">
            {campaign.template.bodyText}
          </p>
        </div>

        <div className="card p-5">
          <h2 className="text-sm font-semibold text-slate-900">Audience</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {campaign.lists.map((l) => (
              <li key={l.listId} className="flex justify-between gap-3">
                <Link href={`/lists/${l.listId}`} className="text-slate-700 hover:text-green-700">{l.list.name}</Link>
                <span className="text-slate-500">{l.list._count.members.toLocaleString('en-IN')}</span>
              </li>
            ))}
            {campaign.lists.length === 0 && <li className="text-slate-500">No lists selected.</li>}
          </ul>

          {campaign.event && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <h3 className="text-xs font-medium tracking-wide text-slate-500 uppercase">Event</h3>
              <Link href={`/events/${campaign.event.id}`} className="text-sm text-slate-800 hover:text-green-700">
                {campaign.event.name}
              </Link>
              <p className="text-xs text-slate-500">{format(campaign.event.startsAt, 'd MMM yyyy, HH:mm')}</p>
            </div>
          )}

          {campaign.totalRecipients > 0 && (
            <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
              {campaign.totalRecipients.toLocaleString('en-IN')} recipients were queued at launch.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { format } from 'date-fns'
import { ArrowLeft, Eye, Paperclip, Pencil } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { campaignProgress, getCampaign } from '@/lib/campaigns/service'
import { CampaignLive } from '@/components/campaigns/CampaignLive'
import { StatusBadge } from '@/components/campaigns/StatusBadge'
import { CampaignStatsPanel } from '@/components/campaigns/CampaignStats'
import { campaignStats } from '@/lib/tracking/service'
import { campaignBounceStats, pollerHealth } from '@/lib/bounces/service'

export const instant = false

export const metadata: Metadata = { title: 'Campaign — InviteFlow' }

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'campaigns.write')
  const canSend = can(me?.role, 'campaigns.send')

  const { id } = await params
  const campaign = await getCampaign(id)
  if (!campaign) notFound()

  const isDraft = campaign.status === 'DRAFT'
  // Serialised for the client component, which then polls the same shape.
  const progress = isDraft ? null : JSON.parse(JSON.stringify(await campaignProgress(id)))
  const stats = isDraft ? null : await campaignStats(id)
  // Phase 8: bounces, plus the poller's own state — a zero bounce count means
  // nothing unless you know whether anything has been reading the mailbox.
  const [bounces, poller] = isDraft ? [null, null] : await Promise.all([campaignBounceStats(id), pollerHealth()])

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link href="/campaigns" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
            <ArrowLeft className="h-4 w-4" />
            Campaigns
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold text-slate-900">{campaign.name}</h1>
            <StatusBadge status={campaign.status} />
          </div>
          <p className="mt-1 text-sm text-slate-600">
            <Link href={`/templates/${campaign.template.id}`} className="hover:text-indigo-700">{campaign.template.name}</Link>
            {' · '}
            {campaign.lists.map((l) => l.list.name).join(', ') || 'no lists'}
            {campaign.createdBy && ` · created by ${campaign.createdBy.name}`}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {isDraft && canWrite && (
            <Link href={`/campaigns/${id}/edit`} className="btn-secondary">
              <Pencil className="h-4 w-4" />
              Edit
            </Link>
          )}
          <Link href={`/campaigns/${id}/preview`} className={isDraft ? 'btn-primary' : 'btn-secondary'}>
            <Eye className="h-4 w-4" />
            {isDraft ? 'Review & send' : 'Preview'}
          </Link>
        </div>
      </div>

      {isDraft ? (
        <>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
            This campaign is a draft — nothing is queued and nothing has been sent. Open{' '}
            <Link href={`/campaigns/${id}/preview`} className="font-medium text-indigo-700 hover:text-indigo-800">
              Review &amp; send
            </Link>{' '}
            to see the final recipient count, a rendered sample and the estimated completion time.
          </div>
          <div className="card grid gap-4 p-5 sm:grid-cols-2">
            <dl className="space-y-1.5 text-sm">
              <Row label="Template">{campaign.template.name}</Row>
              <Row label="Subject">{campaign.template.subject}</Row>
              <Row label="From">{campaign.fromName || '(SMTP default)'} &lt;{campaign.fromEmail || '(SMTP default)'}&gt;</Row>
              <Row label="Reply-To">{campaign.replyTo || '(SMTP default)'}</Row>
            </dl>
            <dl className="space-y-1.5 text-sm">
              <Row label="Audience">
                {campaign.lists.length === 0
                  ? 'no lists'
                  : `${campaign.lists.reduce((n, l) => n + l.list._count.members, 0).toLocaleString('en-IN')} members across ${campaign.lists.length} list${campaign.lists.length === 1 ? '' : 's'}`}
              </Row>
              <Row label="When">
                {campaign.scheduledAt ? format(campaign.scheduledAt, 'd MMM yyyy, HH:mm') : 'Send on confirmation'}
              </Row>
              <Row label="Attachments">{campaign.attachments.length || 'none'}</Row>
              <Row label="Created">{format(campaign.createdAt, 'd MMM yyyy, HH:mm')}</Row>
            </dl>
          </div>
        </>
      ) : (
        <>
          <CampaignLive initial={progress} canSend={canSend} />
          {stats && bounces && poller && (
            <CampaignStatsPanel stats={stats} isTestMode={campaign.isTestMode} bounces={bounces} poller={poller} />
          )}
          <div className="card grid gap-4 p-5 sm:grid-cols-2">
            <dl className="space-y-1.5 text-sm">
              <Row label="Confirmed recipient count">{campaign.totalRecipients.toLocaleString('en-IN')}</Row>
              <Row label="Launched by">{campaign.launchedBy?.name ?? '—'}</Row>
              <Row label="Started">{campaign.startedAt ? format(campaign.startedAt, 'd MMM yyyy, HH:mm:ss') : '—'}</Row>
              <Row label="Finished">{campaign.completedAt ? format(campaign.completedAt, 'd MMM yyyy, HH:mm:ss') : '—'}</Row>
            </dl>
            <dl className="space-y-1.5 text-sm">
              <Row label="From">{campaign.fromName || '(SMTP default)'} &lt;{campaign.fromEmail || '(SMTP default)'}&gt;</Row>
              <Row label="Scheduled for">
                {campaign.scheduledAt ? format(campaign.scheduledAt, 'd MMM yyyy, HH:mm') : 'immediate'}
              </Row>
              <Row label="Paused at">{campaign.pausedAt ? format(campaign.pausedAt, 'd MMM yyyy, HH:mm:ss') : '—'}</Row>
              <Row label="Attachments">
                {campaign.attachments.length === 0 ? (
                  'none'
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                    {campaign.attachments.map((a) => a.name).join(', ')}
                  </span>
                )}
              </Row>
            </dl>
          </div>
        </>
      )}
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="shrink-0 text-slate-500">{label}</dt>
      <dd className="min-w-0 truncate text-right text-slate-800">{children}</dd>
    </div>
  )
}

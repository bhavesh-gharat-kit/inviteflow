import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { format } from 'date-fns'
import { ArrowLeft } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { can, getSessionUser } from '@/lib/rbac'
import { getSequence, listEnrolments, sequenceStats } from '@/lib/sequences/service'
import { firstParam } from '@/lib/utils'
import {
  CONDITION_LABELS,
  ENROLLMENT_PAGE_SIZE,
  STOP_REASON_LABELS,
  enrolmentQuerySchema,
  type ConditionValue,
  type StopReasonValue,
} from '@/lib/validation/sequences'
import { Pagination } from '@/components/ui/Pagination'
import { SequenceControls } from '@/components/sequences/SequenceControls'
import { EnrolPanel } from '@/components/sequences/EnrolPanel'
import { StopEnrolmentButton } from '@/components/sequences/StopEnrolmentButton'

export const instant = false

export const metadata: Metadata = { title: 'Follow-up sequence — InviteFlow' }

export default async function SequencePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params
  const sp = await searchParams
  const seq = await getSequence(id)
  if (!seq) notFound()

  const me = await getSessionUser()
  const canWrite = can(me?.role, 'campaigns.write')
  const canSend = can(me?.role, 'campaigns.send')
  const query = enrolmentQuerySchema.parse({ status: firstParam(sp.status), reason: firstParam(sp.reason), page: firstParam(sp.page) })

  const stepCampaignIds = seq.steps.map((s) => s.campaignId).filter((x): x is string => !!x)
  const [stats, enrolments, lists] = await Promise.all([
    sequenceStats(id, stepCampaignIds),
    listEnrolments(id, query),
    canSend
      ? prisma.contactList.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, _count: { select: { members: true } } } })
      : Promise.resolve([]),
  ])
  const sent = stats.messages.SENT ?? 0
  const queued = (stats.messages.PENDING ?? 0) + (stats.messages.CLAIMED ?? 0)

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <Link href="/sequences" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          Follow-ups
        </Link>
        <div className="mt-2 flex items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-semibold text-slate-900">
              {seq.name}
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${seq.isActive ? 'bg-green-50 text-green-700' : 'bg-slate-100 text-slate-600'}`}>
                {seq.isActive ? 'On' : 'Off'}
              </span>
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {seq.campaign ? <>Follows <Link href={`/campaigns/${seq.campaign.id}`} className="text-indigo-700 hover:underline">{seq.campaign.name}</Link></> : 'Enrolled by hand'}
              {seq.event && <> · event {seq.event.name}</>} · at most {seq.maxFollowUps} follow-up{seq.maxFollowUps === 1 ? '' : 's'} per contact
            </p>
            {seq.description && <p className="mt-1 text-sm text-slate-500">{seq.description}</p>}
          </div>
          <SequenceControls id={seq.id} name={seq.name} isActive={seq.isActive} canWrite={canWrite} canSend={canSend} />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        {[
          ['Active', stats.active],
          ['Stopped', stats.stopped],
          ['Follow-ups queued', queued],
          ['Follow-ups sent', sent],
        ].map(([label, value]) => (
          <div key={label} className="card p-4">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900">{(value as number).toLocaleString('en-IN')}</p>
          </div>
        ))}
      </div>

      <div className="card p-5">
        <h2 className="text-sm font-semibold text-slate-900">Steps</h2>
        <ol className="mt-3 space-y-2 text-sm">
          {seq.steps.map((s) => (
            <li key={s.id} className="flex flex-wrap items-baseline gap-x-2 rounded-lg bg-slate-50 px-3 py-2">
              <span className="font-semibold text-slate-500">{s.position}.</span>
              <span className="text-slate-900">{s.offsetDays === 0 ? 'Straight away' : `${s.offsetDays} day${s.offsetDays === 1 ? '' : 's'} later`}</span>
              <span className="text-slate-500">· {CONDITION_LABELS[s.condition as ConditionValue].toLowerCase()} ·</span>
              <Link href={`/templates/${s.template.id}`} className="text-indigo-700 hover:underline">{s.template.name}</Link>
            </li>
          ))}
        </ol>
        {!seq.isActive && <p className="mt-3 text-xs text-slate-500">Off — nothing is being queued. Switch it on to start.</p>}
      </div>

      {canSend && <EnrolPanel sequenceId={seq.id} lists={lists.map((l) => ({ id: l.id, name: l.name, memberCount: l._count.members }))} />}

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Enrolments</h2>
          <form method="get" className="flex flex-wrap items-center gap-2 text-sm">
            <select name="status" defaultValue={query.status ?? ''} className="field-input !py-1">
              <option value="">Any state</option>
              <option value="ACTIVE">Active</option>
              <option value="STOPPED">Stopped</option>
            </select>
            <select name="reason" defaultValue={query.reason ?? ''} className="field-input !py-1">
              <option value="">Any reason</option>
              {(Object.keys(STOP_REASON_LABELS) as StopReasonValue[]).map((r) => (
                <option key={r} value={r}>{STOP_REASON_LABELS[r]}{stats.reasons.find((x) => x.reason === r) ? ` (${stats.reasons.find((x) => x.reason === r)!.count})` : ''}</option>
              ))}
            </select>
            <button type="submit" className="btn-secondary !py-1">Filter</button>
          </form>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Contact</th>
                <th className="px-4 py-3 font-medium">Progress</th>
                <th className="px-4 py-3 font-medium">State</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {enrolments.rows.map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-3">
                    <Link href={`/contacts/${e.contact.id}`} className="font-medium text-slate-900 hover:text-indigo-700">{e.contact.name || e.contact.email}</Link>
                    <p className="text-xs text-slate-500">{e.contact.email}</p>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    step {Math.min(e.currentStep, seq.steps.length)} of {seq.steps.length}
                    <p className="text-xs text-slate-500">{e.stepsEnqueued} sent/queued{e.stepsSkipped > 0 ? ` · ${e.stepsSkipped} skipped` : ''}</p>
                  </td>
                  <td className="px-4 py-3">
                    {e.status === 'ACTIVE' ? (
                      <>
                        <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">Active</span>
                        <p className="mt-1 text-xs text-slate-500">next check {format(e.nextRunAt, 'd MMM, HH:mm')}</p>
                      </>
                    ) : (
                      <>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          {e.stoppedReason ? STOP_REASON_LABELS[e.stoppedReason as StopReasonValue] : 'Stopped'}
                        </span>
                        {e.stoppedAt && <p className="mt-1 text-xs text-slate-500">{format(e.stoppedAt, 'd MMM, HH:mm')}</p>}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">{canSend && e.status === 'ACTIVE' && <StopEnrolmentButton sequenceId={seq.id} enrolmentId={e.id} />}</td>
                </tr>
              ))}
              {enrolments.rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                    {query.status || query.reason ? 'Nobody matches that.' : seq.campaignId ? 'Nobody yet — contacts are enrolled as the campaign sends to them.' : 'Nobody enrolled yet — enrol a list above.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          basePath={`/sequences/${seq.id}`}
          params={{ status: query.status, reason: query.reason }}
          page={enrolments.page}
          pageCount={enrolments.pageCount}
          total={enrolments.total}
          pageSize={ENROLLMENT_PAGE_SIZE}
        />
      </div>
    </div>
  )
}

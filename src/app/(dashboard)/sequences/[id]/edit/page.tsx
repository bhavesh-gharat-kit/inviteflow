import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { getSequence, sequenceFormOptions } from '@/lib/sequences/service'
import { SequenceForm } from '@/components/sequences/SequenceForm'
import type { ConditionValue } from '@/lib/validation/sequences'

export const instant = false

export const metadata: Metadata = { title: 'Edit follow-up sequence — InviteFlow' }

export default async function EditSequencePage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getSessionUser()
  if (!can(me?.role, 'campaigns.write')) redirect('/forbidden')
  const { id } = await params
  const [seq, options] = await Promise.all([getSequence(id), sequenceFormOptions()])
  if (!seq) notFound()
  if (seq.isActive) redirect(`/sequences/${id}`)

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link href={`/sequences/${id}`} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          {seq.name}
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">Edit sequence</h1>
        <p className="mt-1 text-sm text-slate-600">Only possible while it is switched off, so contacts partway through are never moved to a different step.</p>
      </div>
      <SequenceForm
        options={options}
        sequence={{
          id: seq.id,
          name: seq.name,
          description: seq.description ?? '',
          campaignId: seq.campaignId,
          eventId: seq.eventId,
          maxFollowUps: seq.maxFollowUps,
          steps: seq.steps.map((s) => ({ offsetDays: s.offsetDays, condition: s.condition as ConditionValue, templateId: s.templateId })),
        }}
      />
    </div>
  )
}

import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { sequenceFormOptions } from '@/lib/sequences/service'
import { SequenceForm } from '@/components/sequences/SequenceForm'

export const instant = false

export const metadata: Metadata = { title: 'New follow-up sequence — InviteFlow' }

export default async function NewSequencePage() {
  const me = await getSessionUser()
  if (!can(me?.role, 'campaigns.write')) redirect('/forbidden')
  const options = await sequenceFormOptions()

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link href="/sequences" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          Follow-ups
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">New follow-up sequence</h1>
        <p className="mt-1 text-sm text-slate-600">A new sequence starts switched off. Nothing is queued until you turn it on.</p>
      </div>
      <SequenceForm options={options} />
    </div>
  )
}

import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { EventForm } from '@/components/events/EventForm'

export const instant = false

export const metadata: Metadata = { title: 'New event — InviteFlow' }

export default async function NewEventPage() {
  const me = await getSessionUser()
  // Guarded here as well as in the proxy: the sidebar hiding a link is not a check.
  if (!can(me?.role, 'events.write')) redirect('/forbidden')

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link href="/events" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          Events
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">New event</h1>
        <p className="mt-1 text-sm text-slate-600">
          Create it, then attach it to a campaign — that is what makes{' '}
          <code className="rounded bg-slate-100 px-1 text-xs">{'{{rsvp_url}}'}</code> resolve to a unique link per
          recipient.
        </p>
      </div>
      <EventForm />
    </div>
  )
}

import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { getEvent, schemaOf } from '@/lib/events/service'
import { EventForm } from '@/components/events/EventForm'
import type { EventTypeValue } from '@/lib/validation/events'

export const instant = false

export const metadata: Metadata = { title: 'Edit event — InviteFlow' }

export default async function EditEventPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getSessionUser()
  if (!can(me?.role, 'events.write')) redirect('/forbidden')

  const { id } = await params
  const event = await getEvent(id)
  if (!event) notFound()

  const invited = await (await import('@/lib/prisma')).prisma.invitation.count({ where: { eventId: id } })

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link href={`/events/${id}`} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          {event.name}
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">Edit event</h1>
        {invited > 0 && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            {invited.toLocaleString('en-IN')} invitation{invited === 1 ? ' has' : 's have'} already gone out. Changing
            the date, venue or form here changes what those invitees see when they open their link — the links
            themselves keep working. Answers to a field you remove are kept, and still appear in the export.
          </p>
        )}
      </div>
      <EventForm
        event={{
          id: event.id,
          name: event.name,
          type: event.type as EventTypeValue,
          description: event.description ?? '',
          startsAt: event.startsAt.toISOString(),
          endsAt: event.endsAt?.toISOString() ?? null,
          venue: event.venue ?? '',
          city: event.city ?? '',
          capacity: event.capacity,
          registrationDeadline: event.registrationDeadline?.toISOString() ?? null,
          bannerUrl: event.bannerUrl,
          bannerPath: event.bannerPath,
          formSchema: schemaOf(event),
        }}
      />
    </div>
  )
}

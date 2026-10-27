import type { Metadata } from 'next'
import Link from 'next/link'
import { format } from 'date-fns'
import { Plus, Search } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { listEvents } from '@/lib/events/service'
import { firstParam } from '@/lib/utils'
import { EVENT_PAGE_SIZE, EVENT_TYPES, EVENT_TYPE_LABELS, eventListQuerySchema, type EventTypeValue } from '@/lib/validation/events'
import { Pagination } from '@/components/ui/Pagination'
import { EventRowActions } from '@/components/events/EventRowActions'

export const instant = false

export const metadata: Metadata = { title: 'Events & RSVP — InviteFlow' }

export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'events.write')
  const sp = await searchParams
  const query = eventListQuerySchema.parse({ q: firstParam(sp.q), type: firstParam(sp.type), page: firstParam(sp.page) })
  const { events, total, page, pageCount } = await listEvents(query)

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Events &amp; RSVP</h1>
          <p className="mt-1 text-sm text-slate-600">
            An event turns a campaign into an invitation: every recipient gets their own{' '}
            <code className="rounded bg-slate-100 px-1 text-xs">/rsvp/&lt;token&gt;</code> link — no login — and their
            answers land here.
          </p>
        </div>
        {canWrite && (
          <Link href="/events/new" className="btn-primary shrink-0">
            <Plus className="h-4 w-4" />
            New event
          </Link>
        )}
      </div>

      <form method="get" className="card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-48 flex-1">
          <label htmlFor="q" className="field-label">Search</label>
          <input id="q" name="q" defaultValue={query.q} placeholder="Event name" className="field-input" />
        </div>
        <div>
          <label htmlFor="type" className="field-label">Type</label>
          <select id="type" name="type" defaultValue={query.type ?? ''} className="field-input">
            <option value="">Any</option>
            {EVENT_TYPES.map((t) => (
              <option key={t} value={t}>{EVENT_TYPE_LABELS[t]}</option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn-primary">
          <Search className="h-4 w-4" />
          Search
        </button>
      </form>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Event</th>
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Responses</th>
                <th className="px-4 py-3 font-medium">Capacity</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {events.map((e) => {
                const pending = e.counts.INVITED + e.counts.VIEWED
                const invited = pending + e.counts.ACCEPTED + e.counts.DECLINED + e.counts.WAITLISTED
                return (
                  <tr key={e.id}>
                    <td className="px-4 py-3">
                      <Link href={`/events/${e.id}`} className="font-medium text-slate-900 hover:text-indigo-700">{e.name}</Link>
                      <p className="truncate text-xs text-slate-500">
                        {EVENT_TYPE_LABELS[e.type as EventTypeValue]}
                        {e.city ? ` · ${e.city}` : ''}
                        {e._count.campaigns > 0 && ` · ${e._count.campaigns} campaign${e._count.campaigns === 1 ? '' : 's'}`}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {format(e.startsAt, 'd MMM yyyy')}
                      <p className="text-xs text-slate-500">{format(e.startsAt, 'HH:mm')}</p>
                    </td>
                    <td className="px-4 py-3">
                      {invited === 0 ? (
                        <span className="text-slate-400">not invited yet</span>
                      ) : (
                        <p className="text-xs text-slate-600">
                          <span className="font-medium text-green-700">{e.counts.ACCEPTED} accepted</span>
                          {e.counts.WAITLISTED > 0 && <span className="text-amber-700"> · {e.counts.WAITLISTED} waitlisted</span>}
                          {e.counts.DECLINED > 0 && <span> · {e.counts.DECLINED} declined</span>}
                          {pending > 0 && <span className="text-slate-500"> · {pending} pending</span>}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {e.capacity === null ? (
                        <span className="text-slate-400">unlimited</span>
                      ) : (
                        <>
                          {e.counts.ACCEPTED} / {e.capacity}
                          {e.counts.ACCEPTED >= e.capacity && (
                            <span className="ml-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">full</span>
                          )}
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <EventRowActions id={e.id} name={e.name} canWrite={canWrite} />
                    </td>
                  </tr>
                )
              })}
              {events.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    {query.q || query.type ? 'No events match that.' : 'No events yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          basePath="/events"
          params={{ q: query.q, type: query.type }}
          page={page}
          pageCount={pageCount}
          total={total}
          pageSize={EVENT_PAGE_SIZE}
        />
      </div>
    </div>
  )
}

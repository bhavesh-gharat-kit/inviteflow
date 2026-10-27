import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { format } from 'date-fns'
import { ArrowLeft, CalendarDays, Download, ExternalLink, MapPin, Pencil, Users } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { eventSummary, getEvent, listResponses, schemaOf } from '@/lib/events/service'
import { getSetting } from '@/lib/settings'
import { firstParam } from '@/lib/utils'
import { answerColumns } from '@/lib/events/form-schema'
import {
  EVENT_TYPE_LABELS,
  INVITATION_STATUSES,
  INVITATION_STATUS_CLASSES,
  INVITATION_STATUS_LABELS,
  RESPONSE_PAGE_SIZE,
  responseQuerySchema,
  type EventTypeValue,
  type InvitationStatusValue,
} from '@/lib/validation/events'
import { Pagination } from '@/components/ui/Pagination'
import { PromoteButton } from '@/components/events/PromoteButton'

export const instant = false

export const metadata: Metadata = { title: 'Event — InviteFlow' }

export default async function EventPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params
  const event = await getEvent(id)
  if (!event) notFound()

  const me = await getSessionUser()
  const canWrite = can(me?.role, 'events.write')
  const sp = await searchParams
  const query = responseQuerySchema.parse({ status: firstParam(sp.status), q: firstParam(sp.q), page: firstParam(sp.page) })

  const [summary, { rows, total, page, pageCount }, baseUrl] = await Promise.all([
    eventSummary(event),
    listResponses(id, query),
    getSetting('appBaseUrl'),
  ])
  const fields = answerColumns(schemaOf(event))
  const where = [event.venue, event.city].filter(Boolean).join(', ')

  const exportQs = new URLSearchParams()
  if (query.status) exportQs.set('status', query.status)
  if (query.q) exportQs.set('q', query.q)

  const tiles: { label: string; value: number; tone: string }[] = [
    { label: 'Accepted', value: summary.counts.ACCEPTED, tone: 'text-green-700' },
    { label: 'Waitlisted', value: summary.counts.WAITLISTED, tone: 'text-amber-700' },
    { label: 'Declined', value: summary.counts.DECLINED, tone: 'text-slate-700' },
    { label: 'Pending', value: summary.pending, tone: 'text-slate-500' },
  ]

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <Link href="/events" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          Events
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">{event.name}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-4 w-4 text-slate-400" />
                {format(event.startsAt, 'd MMM yyyy, HH:mm')}
                {event.endsAt && ` – ${format(event.endsAt, 'd MMM yyyy, HH:mm')}`}
              </span>
              {where && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-slate-400" />
                  {where}
                </span>
              )}
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                {EVENT_TYPE_LABELS[event.type as EventTypeValue]}
              </span>
            </p>
          </div>
          {canWrite && (
            <Link href={`/events/${id}/edit`} className="btn-secondary shrink-0">
              <Pencil className="h-4 w-4" />
              Edit
            </Link>
          )}
        </div>
      </div>

      {/* Counts */}
      <div className="grid gap-3 sm:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="card p-4">
            <p className="text-xs tracking-wide text-slate-500 uppercase">{t.label}</p>
            <p className={`mt-1 text-2xl font-semibold ${t.tone}`}>{t.value.toLocaleString('en-IN')}</p>
          </div>
        ))}
      </div>

      <div className="card space-y-2 p-4 text-sm">
        <p className="flex flex-wrap items-center gap-x-6 gap-y-1 text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <Users className="h-4 w-4 text-slate-400" />
            {summary.total.toLocaleString('en-IN')} invited
          </span>
          <span>
            Capacity:{' '}
            {summary.capacity === null ? (
              <strong className="text-slate-800">unlimited</strong>
            ) : (
              <>
                <strong className="text-slate-800">
                  {summary.counts.ACCEPTED} / {summary.capacity}
                </strong>
                {summary.seatsLeft === 0 ? (
                  <span className="ml-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">full</span>
                ) : (
                  <span className="text-slate-500"> · {summary.seatsLeft} left</span>
                )}
              </>
            )}
          </span>
          {summary.participantsAccepted > 0 && (
            <span>
              Participants expected: <strong className="text-slate-800">{summary.participantsAccepted.toLocaleString('en-IN')}</strong>
            </span>
          )}
          <span>
            Registration:{' '}
            {event.registrationDeadline ? (
              summary.deadlinePassed ? (
                <strong className="text-slate-800">closed {format(event.registrationDeadline, 'd MMM, HH:mm')}</strong>
              ) : (
                <strong className="text-slate-800">open until {format(event.registrationDeadline, 'd MMM, HH:mm')}</strong>
              )
            ) : (
              <strong className="text-slate-800">open</strong>
            )}
          </span>
        </p>
        {event.campaigns.length > 0 ? (
          <p className="text-xs text-slate-500">
            Invitations sent by:{' '}
            {event.campaigns.map((c, i) => (
              <span key={c.id}>
                {i > 0 && ', '}
                <Link href={`/campaigns/${c.id}`} className="text-indigo-700 hover:underline">{c.name}</Link>
                <span className="text-slate-400"> ({c.status.toLowerCase()})</span>
              </span>
            ))}
          </p>
        ) : (
          <p className="text-xs text-amber-700">
            No campaign is attached to this event yet, so nobody has been invited. Create a campaign, pick a template
            containing <code className="rounded bg-slate-100 px-1">{'{{rsvp_url}}'}</code>, and attach this event to
            it.
          </p>
        )}
        {/^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(baseUrl) && (
          <p className="text-xs text-amber-700">
            Public base URL is <code className="rounded bg-slate-100 px-1">{baseUrl}</code> — RSVP links in these
            emails will only work on this machine. Set the real URL under Settings → App before a real send.
          </p>
        )}
      </div>

      {/* Responses */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">Responses</h2>
        <div className="flex items-end gap-2">
          <form method="get" className="flex items-end gap-2">
            <div>
              <label htmlFor="q" className="field-label">Search</label>
              <input id="q" name="q" defaultValue={query.q} placeholder="Organisation, team, email" className="field-input" />
            </div>
            <div>
              <label htmlFor="status" className="field-label">Status</label>
              <select id="status" name="status" defaultValue={query.status ?? ''} className="field-input">
                <option value="">Any</option>
                {INVITATION_STATUSES.map((s) => (
                  <option key={s} value={s}>{INVITATION_STATUS_LABELS[s]}</option>
                ))}
              </select>
            </div>
            <button type="submit" className="btn-secondary">Filter</button>
          </form>
          <a
            href={`/api/events/${id}/responses/export${exportQs.toString() ? `?${exportQs}` : ''}`}
            className="btn-primary"
          >
            <Download className="h-4 w-4" />
            Export XLSX
          </a>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Invitee</th>
                <th className="px-4 py-3 font-medium">Status</th>
                {fields.map((f) => (
                  <th key={f.key} className="px-4 py-3 font-medium">{f.label}</th>
                ))}
                <th className="px-4 py-3 font-medium">Responded</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.invitationId}>
                  <td className="px-4 py-3">
                    <span className="font-medium text-slate-900">{r.organisation ?? r.contactName ?? '—'}</span>
                    <p className="truncate text-xs text-slate-500">
                      {r.email ?? 'no email'}
                      {r.city ? ` · ${r.city}` : ''}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                        INVITATION_STATUS_CLASSES[r.status as InvitationStatusValue] ?? 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {INVITATION_STATUS_LABELS[r.status as InvitationStatusValue] ?? r.status}
                    </span>
                  </td>
                  {fields.map((f) => (
                    <td key={f.key} className="max-w-xs px-4 py-3 text-slate-700">
                      {f.type === 'file' ? (
                        r.attachments.length > 0 ? (
                          r.attachments.map((a) => (
                            <a
                              key={a.id}
                              // The stored URL: a /uploads/ path under the
                              // local provider, an absolute CDN URL under s3 or
                              // mediahost. Under "local" that path is public —
                              // the known gap recorded in docs/PLAN.md §9c
                              // applies to RSVP uploads too.
                              href={a.url}
                              className="inline-flex items-center gap-1 text-indigo-700 hover:underline"
                            >
                              <ExternalLink className="h-3 w-3" />
                              {a.name.length > 28 ? `${a.name.slice(0, 25)}…` : a.name}
                            </a>
                          ))
                        ) : (
                          <span className="text-slate-300">—</span>
                        )
                      ) : r.answers[f.key] === undefined || r.answers[f.key] === null || r.answers[f.key] === '' ? (
                        <span className="text-slate-300">—</span>
                      ) : (
                        <span className="line-clamp-2 whitespace-pre-line">{String(r.answers[f.key])}</span>
                      )}
                    </td>
                  ))}
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {r.respondedAt ? format(r.respondedAt, 'd MMM, HH:mm') : '—'}
                  </td>
                  <td className="px-4 py-3">
                    {r.status === 'WAITLISTED' && canWrite && (
                      <PromoteButton
                        eventId={id}
                        invitationId={r.invitationId}
                        who={r.organisation ?? r.contactName ?? 'this invitee'}
                        full={summary.seatsLeft === 0}
                      />
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={fields.length + 4} className="px-4 py-10 text-center text-slate-500">
                    {query.q || query.status ? 'Nothing matches that.' : 'No invitations yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          basePath={`/events/${id}`}
          params={{ q: query.q, status: query.status }}
          page={page}
          pageCount={pageCount}
          total={total}
          pageSize={RESPONSE_PAGE_SIZE}
        />
      </div>
    </div>
  )
}

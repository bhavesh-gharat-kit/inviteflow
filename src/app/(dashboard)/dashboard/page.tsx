import type { Metadata } from 'next'
import Link from 'next/link'
import { CalendarCheck, Info, Plus, Send, TriangleAlert, Upload } from 'lucide-react'
import { CampaignStatus, InvitationStatus, UserRole } from '@prisma/client'
import { can, getSessionUser } from '@/lib/rbac'
import { getDashboardData } from '@/lib/dashboard'

// Everything on this route is derived from the signed-in session, so there is
// nothing to prerender. `instant = false` opts it out of Next 16's
// cacheComponents prerender pass rather than wrapping the whole page in a
// Suspense boundary that would only ever show a skeleton.
export const instant = false

export const metadata: Metadata = { title: 'Dashboard — InviteFlow' }

const STATUS_LABEL: Partial<Record<CampaignStatus, string>> = {
  SENDING: 'Sending',
  SCHEDULED: 'Scheduled',
  PAUSED: 'Paused',
}

const STATUS_TONE: Partial<Record<CampaignStatus, string>> = {
  SENDING: 'bg-indigo-50 text-indigo-700',
  SCHEDULED: 'bg-sky-50 text-sky-700',
  PAUSED: 'bg-amber-50 text-amber-700',
}

const RESPONSE_LABEL: Record<InvitationStatus, { text: string; tone: string }> = {
  ACCEPTED: { text: 'Accepted', tone: 'text-green-700' },
  DECLINED: { text: 'Declined', tone: 'text-slate-600' },
  WAITLISTED: { text: 'Waitlisted', tone: 'text-amber-700' },
  VIEWED: { text: 'Viewed', tone: 'text-slate-500' },
  INVITED: { text: 'Invited', tone: 'text-slate-500' },
}

const num = (n: number) => n.toLocaleString('en-IN')
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—')

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{value}</p>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
    </div>
  )
}

function Meter({ used, cap }: { used: number; cap: number }) {
  const ratio = cap ? Math.min(1, used / cap) : 0
  return (
    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
      <div
        className={`h-full rounded-full ${ratio > 0.9 ? 'bg-amber-500' : 'bg-indigo-500'}`}
        style={{ width: `${ratio * 100}%` }}
      />
    </div>
  )
}

function Panel({
  title,
  href,
  linkText,
  children,
}: {
  title: string
  href?: string
  linkText?: string
  children: React.ReactNode
}) {
  return (
    <section className="card overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {href && (
          <Link href={href} className="text-xs font-medium text-indigo-600 hover:text-indigo-800">
            {linkText}
          </Link>
        )}
      </div>
      {children}
    </section>
  )
}

export default async function DashboardPage() {
  const user = await getSessionUser()
  const role = user?.role ?? ''
  const isAdmin = role === UserRole.ADMIN
  const data = await getDashboardData()

  const when = new Intl.DateTimeFormat('en-IN', {
    timeZone: data.timezone,
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
  const warnings = data.warnings.filter((w) => isAdmin || !w.adminOnly)

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Welcome back, {user?.name.split(' ')[0]}</h1>
          <p className="mt-1 text-sm text-slate-600">
            What is sending, what is coming up, and how the last 30 days went.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can(role, 'contacts.write') && (
            <Link href="/import/new" className="btn-secondary">
              <Upload className="h-4 w-4" /> Import contacts
            </Link>
          )}
          {can(role, 'events.write') && (
            <Link href="/events/new" className="btn-secondary">
              <CalendarCheck className="h-4 w-4" /> New event
            </Link>
          )}
          {can(role, 'campaigns.write') && (
            <Link href="/campaigns/new" className="btn-primary">
              <Plus className="h-4 w-4" /> New campaign
            </Link>
          )}
        </div>
      </div>

      {warnings.length > 0 && (
        <ul className="space-y-2">
          {warnings.map((w) => (
            <li
              key={w.text}
              className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${
                w.tone === 'warn'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-sky-200 bg-sky-50 text-sky-900'
              }`}
            >
              {w.tone === 'warn' ? (
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              ) : (
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
              )}
              <span className="flex-1">{w.text}</span>
              {w.href && (
                <Link href={w.href} className="shrink-0 font-medium underline underline-offset-2">
                  {w.href.startsWith('/settings') ? 'Open settings' : 'View'}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Sending today, against the caps. */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="card p-4">
          <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Sent in the last hour</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">
            {num(data.sentLastHour)}{' '}
            <span className="text-sm font-normal text-slate-500">of {num(data.maxPerHour)} allowed</span>
          </p>
          <Meter used={data.sentLastHour} cap={data.maxPerHour} />
        </div>
        <div className="card p-4">
          <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Sent today</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">
            {num(data.sentToday)}{' '}
            <span className="text-sm font-normal text-slate-500">of {num(data.maxPerDay)} allowed</span>
          </p>
          <Meter used={data.sentToday} cap={data.maxPerDay} />
        </div>
      </div>

      {/* Last 30 days. Same definitions as Reports, test sends excluded. */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Last 30 days</h2>
          <Link href="/reports" className="text-xs font-medium text-indigo-600 hover:text-indigo-800">
            Full reports
          </Link>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Stat label="Emails sent" value={num(data.last30.sent)} note="Test sends not counted" />
          <Stat
            label="Opened"
            value={pct(data.last30.opened, data.last30.sent)}
            note={`${num(data.last30.opened)} people · approximate`}
          />
          <Stat
            label="Clicked"
            value={pct(data.last30.clickers, data.last30.sent)}
            note={`${num(data.last30.clickers)} people`}
          />
          <Stat label="Unsubscribed" value={num(data.last30.unsubscribed)} />
          <Stat label="Hard bounces" value={num(data.last30.hardBounces)} note="Addresses suppressed" />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Sending and scheduled" href="/campaigns" linkText="All campaigns">
          {data.active.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">Nothing is sending or scheduled right now.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.active.map((c) => {
                const done = c.total ? (c.total - c.left) / c.total : 0
                return (
                  <li key={c.id} className="px-5 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <Link
                        href={`/campaigns/${c.id}`}
                        className="truncate text-sm font-medium text-slate-900 hover:text-indigo-700"
                      >
                        {c.name}
                      </Link>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_TONE[c.status] ?? ''}`}
                      >
                        {STATUS_LABEL[c.status] ?? c.status}
                        {c.isTestMode && ' · test'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {c.status === CampaignStatus.SCHEDULED && c.scheduledAt
                        ? `Starts ${when.format(c.scheduledAt)} · ${num(c.total)} recipients`
                        : `${num(c.sent)} sent · ${num(c.left)} left of ${num(c.total)}`}
                    </p>
                    {c.status !== CampaignStatus.SCHEDULED && <Meter used={done} cap={1} />}
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>

        <Panel title="Upcoming events" href="/events" linkText="All events">
          {data.upcoming.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">No upcoming events.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.upcoming.map((e) => (
                <li key={e.id} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <Link
                      href={`/events/${e.id}`}
                      className="truncate text-sm font-medium text-slate-900 hover:text-indigo-700"
                    >
                      {e.name}
                    </Link>
                    <span className="shrink-0 text-xs text-slate-500">{when.format(e.startsAt)}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {e.invited === 0
                      ? 'No invitations sent yet'
                      : `${num(e.accepted)} accepted${e.capacity ? ` of ${num(e.capacity)} places` : ''} · ${num(e.declined)} declined${
                          e.waitlisted ? ` · ${num(e.waitlisted)} waitlisted` : ''
                        } · ${num(e.invited)} invited`}
                  </p>
                  {e.capacity ? <Meter used={e.accepted} cap={e.capacity} /> : null}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {can(role, 'responses.read') && (
        <Panel title="Latest RSVP responses">
          {data.responses.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">No responses yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.responses.map((r) => (
                <li
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-2.5 text-sm"
                >
                  <span className="min-w-0 truncate">
                    <span className="font-medium text-slate-900">{r.who}</span>
                    <span className={`ml-2 ${RESPONSE_LABEL[r.status].tone}`}>
                      {RESPONSE_LABEL[r.status].text.toLowerCase()}
                    </span>
                    <span className="text-slate-500"> · </span>
                    <Link href={`/events/${r.eventId}`} className="text-slate-600 hover:text-indigo-700">
                      {r.eventName}
                    </Link>
                  </span>
                  <span className="shrink-0 text-xs text-slate-500">{when.format(r.respondedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      {data.active.length === 0 && data.last30.sent === 0 && can(role, 'campaigns.write') && (
        <div className="card flex items-center gap-4 p-5">
          <Send className="h-8 w-8 shrink-0 text-indigo-500" />
          <div className="text-sm text-slate-600">
            <p className="font-medium text-slate-900">Ready for your first send?</p>
            <p className="mt-0.5">
              Import contacts into a list, write a template, then create a campaign. Nothing goes out until you confirm
              the preview.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}

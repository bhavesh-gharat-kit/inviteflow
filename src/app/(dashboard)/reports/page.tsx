import type { Metadata } from 'next'
import Link from 'next/link'
import { format } from 'date-fns'
import { AlertTriangle, CheckCircle2, Download, Info, MailWarning } from 'lucide-react'
import { getSessionUser } from '@/lib/rbac'
import { buildReport } from '@/lib/reports/service'
import { pollerHealth } from '@/lib/bounces/service'
import { firstParam } from '@/lib/utils'
import { REPORT_RANGES, REPORT_RANGE_LABELS, reportQuerySchema } from '@/lib/validation/reports'
import { ProportionBar, SendTimesChart, SendsOverTime, WeekdayChart } from '@/components/reports/Charts'

export const instant = false

export const metadata: Metadata = { title: 'Reports — InviteFlow' }

const num = (v: number) => v.toLocaleString('en-IN')
const rate = (part: number, whole: number, places = 1) => (whole > 0 ? `${((part / whole) * 100).toFixed(places)}%` : '—')

/** Colours reused by every proportion bar, so one colour means one thing. */
const COLOURS = {
  delivered: '#6366f1',
  hard: '#b91c1c',
  soft: '#f59e0b',
  accepted: '#16a34a',
  declined: '#94a3b8',
  waitlisted: '#a855f7',
  viewed: '#60a5fa',
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const me = await getSessionUser()
  const sp = await searchParams
  const { days } = reportQuerySchema.parse({ days: firstParam(sp.days) })
  const [data, poller] = await Promise.all([buildReport(days), pollerHealth()])
  const t = data.totals

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Reports</h1>
          <p className="mt-1 text-sm text-slate-600">
            {format(data.range.from, 'd MMM yyyy')} – {format(data.range.to, 'd MMM yyyy')} · {data.range.days} days ·
            all times in {data.range.timezone}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Date range" className="flex rounded-lg border border-slate-200 p-0.5">
            {REPORT_RANGES.map((option) => (
              <Link
                key={option}
                href={`/reports?days=${option}`}
                aria-current={option === data.range.days ? 'page' : undefined}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  option === data.range.days ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {REPORT_RANGE_LABELS[option]}
              </Link>
            ))}
          </nav>
          <a href={`/api/reports/export?days=${data.range.days}&format=xlsx`} className="btn-primary">
            <Download className="h-4 w-4" />
            XLSX
          </a>
          <a href={`/api/reports/export?days=${data.range.days}&format=csv&section=campaigns`} className="btn-secondary">
            <Download className="h-4 w-4" />
            CSV
          </a>
        </div>
      </div>

      {/* ─── the bounce poller's own state ────────────────────────────────── */}
      {/* First, not last: every bounce number below is only as current as this. */}
      <PollerBanner poller={poller} />

      {/* ─── headline numbers ─────────────────────────────────────────────── */}
      <section aria-labelledby="totals-heading" className="space-y-3">
        <h2 id="totals-heading" className="sr-only">
          Totals
        </h2>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tile label="Sent" value={num(t.sent)} sub={`${num(t.campaigns)} campaign${t.campaigns === 1 ? '' : 's'} started`} />
          <Tile
            label="Delivered"
            value={num(t.delivered)}
            sub={`${rate(t.delivered, t.sent)} of sent — i.e. no bounce came back`}
          />
          <Tile
            label="Unique clickers"
            value={num(t.clickers)}
            sub={`${rate(t.clickers, t.sent)} of sent · ${num(t.totalClicks)} click${t.totalClicks === 1 ? '' : 's'}`}
            strong
          />
          <Tile
            label="Unsubscribes"
            value={num(t.unsubscribed)}
            sub={`${rate(t.unsubscribed, t.sent)} of sent`}
            tone={t.sent >= 500 && t.unsubscribed / Math.max(t.sent, 1) > 0.005 ? 'warn' : undefined}
          />
          {/* Message-level, so an address that bounced four times counts once.
              The report count is shown beside it rather than instead of it. */}
          <Tile
            label="Hard bounces"
            value={num(t.hardBouncedMessages)}
            sub={`${rate(t.hardBouncedMessages, t.sent)} of sent — addresses suppressed`}
            tone={t.sent >= 500 && t.hardBouncedMessages / Math.max(t.sent, 1) > 0.02 ? 'warn' : undefined}
          />
          <Tile
            label="Soft bounces"
            value={num(t.softBouncedMessages)}
            sub={`${rate(t.softBouncedMessages, t.sent)} of sent — counted, not suppressed yet`}
          />
          <Tile label="Opens (approximate)" value={num(t.opened)} sub={`${rate(t.opened, t.sent)} of sent · ${num(t.totalOpens)} pixel hits`} muted />
          <Tile
            label="Bounces needing review"
            value={num(t.bouncesNeedingReview)}
            sub="matched by address only, so deliberately not acted on"
            muted={t.bouncesNeedingReview === 0}
          />
        </dl>

        <p className="flex gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
          <span>
            <strong className="font-medium text-slate-700">What these numbers are not.</strong>{' '}
            &ldquo;Delivered&rdquo; means no bounce report has arrived — SMTP issues no delivery receipts, so it is an
            absence of bad news rather than confirmation. Opens are a weak signal in both directions: Apple Mail Privacy
            Protection loads the pixel for every message whether or not anyone reads it, and clients that block images
            never load it at all. Clicks are the signal worth acting on.
            {' '}
            Bounce counts above are <strong className="font-medium text-slate-700">messages</strong>, not reports: a
            single address can produce several reports as a mail server retries, and {num(t.hardBounces + t.softBounces)}{' '}
            report{t.hardBounces + t.softBounces === 1 ? '' : 's'} arrived in this period. The Bounces section below
            counts reports, because what the servers said is a different question from how many messages failed.
            {t.excludedTestSends > 0 && (
              <>
                {' '}
                {num(t.excludedTestSends)} test-mode message{t.excludedTestSends === 1 ? '' : 's'} are excluded from
                every figure here: that mail went to the test addresses, not to the contacts.
              </>
            )}
          </span>
        </p>
      </section>

      {/* ─── sends over time ──────────────────────────────────────────────── */}
      <section className="card space-y-1 p-5" aria-labelledby="overtime-heading">
        <h2 id="overtime-heading" className="text-sm font-semibold text-slate-900">
          Sends over time
        </h2>
        <p className="pb-2 text-xs text-slate-500">
          Opens and clicks are left off this chart on purpose: they trickle in over the days after a send, so drawing
          them against the send date would suggest a relationship that is not there. They are in the table below and in
          the export.
        </p>
        <SendsOverTime points={data.overTime} timezone={data.range.timezone} />
      </section>

      {/* ─── campaign comparison ─────────────────────────────────────────── */}
      <section className="card overflow-hidden" aria-labelledby="campaigns-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2 p-5 pb-3">
          <h2 id="campaigns-heading" className="text-sm font-semibold text-slate-900">
            Campaign comparison
          </h2>
          <p className="text-xs text-slate-500">Rates are of messages sent. Follow-up sequence steps are not listed separately.</p>
        </div>
        {data.campaigns.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-slate-500">No campaign sent anything in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-y border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
                <tr>
                  <th scope="col" className="px-5 py-2 font-medium">Campaign</th>
                  <th scope="col" className="px-2 py-2 font-medium">Outcome</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Sent</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Bounced</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Clicked</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Unsub</th>
                  <th scope="col" className="px-5 py-2 text-right font-medium">Opened<span className="font-normal normal-case"> (approx)</span></th>
                </tr>
              </thead>
              <tbody>
                {data.campaigns.map((c) => {
                  const delivered = Math.max(0, c.sent - c.hardBounces - c.softBounces)
                  return (
                    <tr key={c.id} className="border-b border-slate-100 last:border-0 align-middle">
                      <td className="max-w-0 px-5 py-2">
                        <Link href={`/campaigns/${c.id}`} className="block truncate font-medium text-slate-800 hover:text-indigo-700" title={c.name}>
                          {c.name}
                        </Link>
                        <p className="truncate text-xs text-slate-500">
                          {c.startedAt ? format(c.startedAt, 'd MMM yyyy, HH:mm') : 'not started'}
                          {c.eventName && ` · ${c.eventName}`}
                          {c.wasTestMode && ' · test mode'}
                        </p>
                      </td>
                      <td className="w-28 px-2 py-2">
                        <ProportionBar
                          total={c.sent}
                          label={`${c.name}: ${num(delivered)} of ${num(c.sent)} with no bounce reported`}
                          segments={[
                            { name: 'no bounce reported', value: delivered, colour: COLOURS.delivered },
                            { name: 'soft bounce', value: c.softBounces, colour: COLOURS.soft },
                            { name: 'hard bounce', value: c.hardBounces, colour: COLOURS.hard },
                          ]}
                        />
                        <p className="mt-1 text-[11px] text-slate-500">{rate(delivered, c.sent, 0)} clean</p>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{num(c.sent)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {c.hardBounces + c.softBounces === 0 ? (
                          <span className="text-slate-400">0</span>
                        ) : (
                          <span
                            title={`${num(c.hardBounces)} message${c.hardBounces === 1 ? '' : 's'} hard-bounced, ${num(c.softBounces)} soft — from ${num(c.bounceReports)} report${c.bounceReports === 1 ? '' : 's'}`}
                          >
                            {num(c.hardBounces + c.softBounces)}
                            <span className="ml-1 text-[11px] text-slate-500">{rate(c.hardBounces + c.softBounces, c.sent, 1)}</span>
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums font-medium">
                        {num(c.clickers)}
                        <span className="ml-1 text-[11px] font-normal text-slate-500">{rate(c.clickers, c.sent, 1)}</span>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {num(c.unsubscribed)}
                        <span className="ml-1 text-[11px] text-slate-500">{rate(c.unsubscribed, c.sent, 1)}</span>
                      </td>
                      <td className="px-5 py-2 text-right tabular-nums text-slate-500">
                        {num(c.opened)}
                        <span className="ml-1 text-[11px]">{rate(c.opened, c.sent, 1)}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ─── bounces ─────────────────────────────────────────────────────── */}
      <section className="card space-y-4 p-5" aria-labelledby="bounces-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="bounces-heading" className="text-sm font-semibold text-slate-900">
            Bounce reports
          </h2>
          <p className="text-xs text-slate-500">
            {num(data.bounces.suppressed)} address{data.bounces.suppressed === 1 ? '' : 'es'} suppressed by the poller in
            this period
          </p>
        </div>

        <dl className="grid gap-3 sm:grid-cols-4">
          <Tile label="Hard" value={num(data.bounces.hard)} sub="reports saying the address is wrong — suppressed at once" />
          <Tile label="Soft" value={num(data.bounces.soft)} sub="reports that are temporary, or about us — counted" />
          <Tile label="Auto-replies" value={num(data.bounces.autoReplies)} sub="out-of-office — never a bounce" muted />
          <Tile label="Unreadable" value={num(data.bounces.unreadable)} sub="looked like a report, could not be parsed" muted={data.bounces.unreadable === 0} tone={data.bounces.unreadable > 0 ? 'warn' : undefined} />
        </dl>

        {data.bounces.byReason.length === 0 ? (
          <p className="text-sm text-slate-500">No bounce reports have been recorded in this period.</p>
        ) : (
          <div>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Why they bounced</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th scope="col" className="py-1.5 pr-3 font-medium">Type</th>
                    <th scope="col" className="px-2 py-1.5 font-medium">Status</th>
                    <th scope="col" className="px-2 py-1.5 text-right font-medium">Count</th>
                    <th scope="col" className="py-1.5 pl-2 font-medium">What the server said</th>
                  </tr>
                </thead>
                <tbody>
                  {data.bounces.byReason.map((r) => (
                    <tr key={`${r.type}-${r.statusCode ?? 'none'}`} className="border-b border-slate-100 last:border-0">
                      <td className="py-1.5 pr-3">
                        <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${r.type === 'HARD' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
                          {r.type === 'HARD' ? 'Hard' : 'Soft'}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 font-mono text-xs text-slate-700">{r.statusCode ?? '—'}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{num(r.count)}</td>
                      <td className="max-w-0 py-1.5 pl-2">
                        <span className="block truncate text-xs text-slate-600" title={r.example ?? ''}>
                          {r.example ?? '—'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.bounces.byFormat.length > 0 && (
              <p className="mt-3 text-xs text-slate-500">
                Read as:{' '}
                {data.bounces.byFormat.map((f, i) => (
                  <span key={f.format}>
                    {i > 0 && ' · '}
                    <span className="font-mono">{f.format}</span> {num(f.count)}
                  </span>
                ))}
                . <span className="font-mono">dsn</span> is a standards-compliant report;{' '}
                <span className="font-mono">text</span> was scraped from a non-standard one.
              </p>
            )}
          </div>
        )}

        {data.bounces.needsReview > 0 && (
          <p className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {num(data.bounces.needsReview)} bounce{data.bounces.needsReview === 1 ? '' : 's'} could only be matched to a
              send by email address. Anyone can post a forged report to the sending mailbox naming any address, so these
              were recorded and <strong className="font-medium">deliberately not allowed to suppress anything</strong>. If
              they look genuine, suppress those addresses by hand on{' '}
              <Link href="/suppression" className="font-medium underline">
                the suppression screen
              </Link>
              .
            </span>
          </p>
        )}
      </section>

      {/* ─── events ──────────────────────────────────────────────────────── */}
      <section className="card overflow-hidden" aria-labelledby="events-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2 p-5 pb-3">
          <h2 id="events-heading" className="text-sm font-semibold text-slate-900">
            Event response rates
          </h2>
          <p className="text-xs text-slate-500">Of invitations sent, not of the contact list</p>
        </div>
        {data.events.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-slate-500">No invitations went out in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-y border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
                <tr>
                  <th scope="col" className="px-5 py-2 font-medium">Event</th>
                  <th scope="col" className="px-2 py-2 font-medium">Responses</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Invited</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Accepted</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Declined</th>
                  <th scope="col" className="px-5 py-2 text-right font-medium">Replied</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((e) => {
                  const replied = e.accepted + e.declined + e.waitlisted
                  return (
                    <tr key={e.id} className="border-b border-slate-100 last:border-0">
                      <td className="max-w-0 px-5 py-2">
                        <Link href={`/events/${e.id}`} className="block truncate font-medium text-slate-800 hover:text-indigo-700" title={e.name}>
                          {e.name}
                        </Link>
                        <p className="text-xs text-slate-500">
                          {format(e.startsAt, 'd MMM yyyy')}
                          {e.capacity !== null && ` · capacity ${num(e.capacity)}`}
                          {e.waitlisted > 0 && ` · ${num(e.waitlisted)} waitlisted`}
                        </p>
                      </td>
                      <td className="w-32 px-2 py-2">
                        <ProportionBar
                          total={e.invited}
                          label={`${e.name}: ${num(e.accepted)} accepted, ${num(e.declined)} declined, ${num(e.noResponse)} no response, of ${num(e.invited)} invited`}
                          segments={[
                            { name: 'accepted', value: e.accepted, colour: COLOURS.accepted },
                            { name: 'waitlisted', value: e.waitlisted, colour: COLOURS.waitlisted },
                            { name: 'declined', value: e.declined, colour: COLOURS.declined },
                            { name: 'opened the page, no answer', value: e.viewed, colour: COLOURS.viewed },
                          ]}
                        />
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{num(e.invited)}</td>
                      <td className="px-2 py-2 text-right tabular-nums font-medium text-green-700">
                        {num(e.accepted)}
                        <span className="ml-1 text-[11px] font-normal text-slate-500">{rate(e.accepted, e.invited, 0)}</span>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-slate-600">{num(e.declined)}</td>
                      <td className="px-5 py-2 text-right tabular-nums">
                        {num(replied)}
                        <span className="ml-1 text-[11px] text-slate-500">{rate(replied, e.invited, 0)}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <p className="px-5 py-3 text-xs text-slate-500">
              <span className="inline-block h-2.5 w-2.5 align-middle" style={{ backgroundColor: COLOURS.accepted }} />{' '}
              accepted ·{' '}
              <span className="inline-block h-2.5 w-2.5 align-middle" style={{ backgroundColor: COLOURS.waitlisted }} />{' '}
              waitlisted ·{' '}
              <span className="inline-block h-2.5 w-2.5 align-middle" style={{ backgroundColor: COLOURS.declined }} />{' '}
              declined ·{' '}
              <span className="inline-block h-2.5 w-2.5 align-middle" style={{ backgroundColor: COLOURS.viewed }} />{' '}
              opened the page without answering · the remainder never responded
            </p>
          </div>
        )}
      </section>

      {/* ─── send times ──────────────────────────────────────────────────── */}
      <section className="card space-y-4 p-5" aria-labelledby="times-heading">
        <h2 id="times-heading" className="text-sm font-semibold text-slate-900">
          Send times
        </h2>
        <SendTimesChart times={data.sendTimes} timezone={data.range.timezone} />
        <div>
          <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">By day of week</h3>
          <WeekdayChart times={data.sendTimes} />
        </div>
      </section>

      <p className="pb-2 text-xs text-slate-500">
        Signed in as {me?.name}. Exports carry the same numbers and the same caveats — the XLSX leads with a sheet
        stating them, so a spreadsheet forwarded to someone else does not arrive without them.
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------

function Tile({
  label,
  value,
  sub,
  strong,
  muted,
  tone,
}: {
  label: string
  value: string
  sub: string
  strong?: boolean
  muted?: boolean
  tone?: 'warn'
}) {
  return (
    <div
      className={`rounded-lg border p-3 ${
        tone === 'warn' ? 'border-amber-200 bg-amber-50/50' : strong ? 'border-indigo-200 bg-indigo-50/50' : 'border-slate-200'
      }`}
    >
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={`mt-0.5 text-2xl font-semibold tabular-nums ${muted ? 'text-slate-500' : 'text-slate-900'}`}>{value}</dd>
      <p className="mt-0.5 text-xs text-slate-500">{sub}</p>
    </div>
  )
}

/**
 * The state of the bounce poller, at the top of the screen.
 *
 * Placed above the numbers because a stale or switched-off poller makes every
 * bounce figure below it a floor rather than a count — and a poller that has
 * been failing to authenticate for a week is otherwise invisible.
 */
function PollerBanner({ poller }: { poller: Awaited<ReturnType<typeof pollerHealth>> }) {
  if (!poller.configured) {
    return (
      <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <MailWarning className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div>
          <p className="font-medium">No bounce poller is configured, so every bounce figure below is zero by default</p>
          <p className="mt-1">
            SMTP gives no delivery webhooks: the only way to learn that an address is dead is to read the reports the
            mail server sends back. Set the IMAP details under{' '}
            <Link href="/settings" className="font-medium underline">
              Settings → Bounce handling
            </Link>
            . Until then a dead address stays on the list and is mailed every campaign, which is what gets a sending
            domain blocked.
          </p>
        </div>
      </div>
    )
  }

  if (poller.lastError) {
    return (
      <div className="flex gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
        <div>
          <p className="font-medium">The last bounce poll failed</p>
          <p className="mt-1 font-mono text-xs break-all">{poller.lastError}</p>
          <p className="mt-1">
            Last attempt {poller.lastPolledAt ? format(poller.lastPolledAt, 'd MMM yyyy, HH:mm') : 'never'} on{' '}
            {poller.mailbox}. Bounce numbers below stop at whatever was read before this started.
          </p>
        </div>
      </div>
    )
  }

  if (!poller.enabled || poller.stale) {
    return (
      <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <MailWarning className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div>
          <p className="font-medium">
            {!poller.enabled
              ? 'Bounce polling is switched off'
              : poller.lastPolledAt === null
                ? 'The bounce poller is configured but has never run'
                : `The bounce poller has not run for over ${poller.staleAfterHours} hours`}
          </p>
          <p className="mt-1">
            {poller.lastPolledAt
              ? `Last read ${format(poller.lastPolledAt, 'd MMM yyyy, HH:mm')}. `
              : 'Nothing has been read yet. '}
            Bounce figures below are a floor, not a count. The runner needs to be running
            (<code className="rounded bg-amber-100 px-1 text-xs">npm run worker</code>) or a cron hitting{' '}
            <code className="rounded bg-amber-100 px-1 text-xs">/api/cron/bounces</code>.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
      <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" />
      <span>
        Bounce poller read <strong className="font-medium text-slate-800">{poller.mailbox}</strong>{' '}
        {/* `stale` is true whenever lastPolledAt is null, so reaching here means
            it is set — but say so for the type checker rather than asserting. */}
        {poller.lastPolledAt ? format(poller.lastPolledAt, 'd MMM, HH:mm') : 'just now'}
      </span>
      <span className="text-slate-400">·</span>
      <span>
        {num(poller.messagesSeen)} message{poller.messagesSeen === 1 ? '' : 's'} examined, {num(poller.bouncesFound)}{' '}
        bounce{poller.bouncesFound === 1 ? '' : 's'} found, all time
      </span>
    </div>
  )
}

import Link from 'next/link'
import { AlertTriangle, ExternalLink, Info, MailWarning } from 'lucide-react'
import type { CampaignStats } from '@/lib/tracking/service'
import type { CampaignBounceStats } from '@/lib/bounces/service'
import type { PollerHealth } from '@/lib/bounces/service'

const pct = (n: number, of: number) => (of > 0 ? `${((n / of) * 100).toFixed(of >= 1000 ? 1 : 0)}%` : '—')
const num = (n: number) => n.toLocaleString('en-IN')

/**
 * Engagement numbers for a sent campaign.
 *
 * The ordering is the message: clicks lead because a click is a person doing
 * something. Opens come last, labelled approximate, with the reasons stated —
 * an open rate shown without that caveat gets quoted as if it were true.
 */
export function CampaignStatsPanel({
  stats,
  isTestMode,
  bounces,
  poller,
}: {
  stats: CampaignStats
  isTestMode: boolean
  bounces: CampaignBounceStats
  poller: PollerHealth
}) {
  const { sent } = stats
  // Phase 8. "Delivered" is the best this app can say over plain SMTP: there
  // are no delivery receipts, so it is sent minus whatever bounced back.
  //
  // bounces.hard/soft are MESSAGE counts, not report counts — a mail server
  // retrying a full mailbox four times sends four reports about one message,
  // and subtracting those would under-report delivery by three.
  const delivered = Math.max(0, sent - bounces.hard - bounces.soft)
  return (
    <section className="card space-y-4 p-5" aria-labelledby="engagement-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="engagement-heading" className="text-sm font-semibold text-slate-900">Engagement</h2>
        <p className="text-xs text-slate-500">Rates are of {num(sent)} sent.</p>
      </div>

      {isTestMode && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Test-mode campaign: mail went to the test addresses, but these numbers are recorded against the intended recipients.
          Clicking Unsubscribe in a test email unsubscribes that real contact.
        </p>
      )}

      <dl className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Delivered"
          value={num(delivered)}
          sub={`${pct(delivered, sent)} of sent — no bounce came back`}
        />
        <Stat
          label="Hard bounces"
          value={num(bounces.hard)}
          sub={bounces.hard === 0 ? 'none — no dead addresses reported' : `${pct(bounces.hard, sent)} of sent · ${num(bounces.suppressed)} address${bounces.suppressed === 1 ? '' : 'es'} suppressed`}
          tone={bounces.hard > 0 ? 'warn' : undefined}
        />
        <Stat
          label="Soft bounces"
          value={num(bounces.soft)}
          sub={
            bounces.soft === 0
              ? 'none'
              : `${pct(bounces.soft, sent)} of sent — counted, not suppressed on one failure${
                  bounces.reports > bounces.hard + bounces.soft ? ` · ${num(bounces.reports)} reports in total` : ''
                }`
          }
          muted={bounces.soft === 0}
        />
      </dl>

      <BounceNote bounces={bounces} poller={poller} sent={sent} />

      <dl className="grid gap-3 sm:grid-cols-3">
        <Stat label="Unique clickers" value={num(stats.uniqueClickers)} sub={`${pct(stats.uniqueClickers, sent)} of sent · ${num(stats.totalClicks)} click${stats.totalClicks === 1 ? '' : 's'} in total`} strong />
        <Stat label="Unsubscribes" value={num(stats.unsubscribed)} sub={`${pct(stats.unsubscribed, sent)} of sent`} />
        <Stat label="Opens (approximate)" value={num(stats.opened)} sub={`${pct(stats.opened, sent)} of sent · ${num(stats.totalOpens)} pixel hit${stats.totalOpens === 1 ? '' : 's'}`} muted />
      </dl>

      <p className="flex gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span>
          <strong className="font-medium text-slate-700">Treat opens as a rough hint, not a count of readers.</strong>{' '}
          Apple Mail Privacy Protection downloads images for every message on delivery, so those recipients show as opened even if they never looked.
          Clients that block images never load the tracking pixel, so real readers go uncounted.
          Clicks are the dependable signal — though some security scanners also follow links, which can add a few clicks that no person made.
        </span>
      </p>

      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Clicks by link</h3>
        {stats.links.length === 0 ? (
          <p className="text-sm text-slate-500">This campaign has no tracked links yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-1.5 pr-4 font-medium">Link</th>
                  <th className="px-2 py-1.5 text-right font-medium">Unique</th>
                  <th className="py-1.5 pl-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {stats.links.map((l) => (
                  <tr key={l.id} className="border-b border-slate-100 last:border-0">
                    <td className="w-full max-w-0 py-1.5 pr-4">
                      <a href={l.url} target="_blank" rel="noreferrer noopener" className="flex items-center gap-1 truncate text-slate-800 hover:text-indigo-700" title={l.url}>
                        <span className="truncate">{l.url}</span>
                        <ExternalLink className="h-3 w-3 shrink-0 text-slate-400" />
                      </a>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(l.uniqueClickers)}</td>
                    <td className="py-1.5 pl-2 text-right tabular-nums text-slate-500">{num(l.clicks)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}

function Stat({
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
 * The honest footnote under the bounce numbers.
 *
 * Three different things can make a bounce count zero, and they mean opposite
 * things: nothing bounced, nothing has been read yet, or no poller exists. A
 * bare "0 hard bounces" next to a 10,000-recipient campaign reads as good news
 * in all three cases, which is why this says which one it is.
 */
function BounceNote({ bounces, poller, sent }: { bounces: CampaignBounceStats; poller: PollerHealth; sent: number }) {
  if (!poller.configured || !poller.enabled) {
    return (
      <p className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
        <MailWarning className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          <strong className="font-medium">These bounce figures are zero because nothing is reading the mailbox</strong>,
          not because nothing bounced. SMTP has no delivery webhooks, so dead addresses are only discovered by reading
          the reports the mail server sends back. Set it up under{' '}
          <Link href="/settings" className="font-medium underline">
            Settings → Bounce handling
          </Link>
          .
        </span>
      </p>
    )
  }

  return (
    <p className="flex gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
      <span>
        <strong className="font-medium text-slate-700">&ldquo;Delivered&rdquo; means no bounce report arrived.</strong>{' '}
        SMTP issues no delivery receipts, so this is an absence of bad news rather than confirmation that anyone received
        it. A bounce can also arrive hours or days after the send, so a recent campaign under-reports.
        {poller.lastError ? (
          <>
            {' '}
            <strong className="font-medium text-red-700">The last poll failed</strong> ({poller.lastError}), so nothing
            newer than that has been read.
          </>
        ) : poller.stale ? (
          <> The poller has not run recently, so treat these as a floor.</>
        ) : null}
        {bounces.needsReview > 0 && (
          <>
            {' '}
            {bounces.needsReview} report{bounces.needsReview === 1 ? '' : 's'} for this campaign could only be matched by
            email address; a forged report can do the same, so{' '}
            <strong className="font-medium text-slate-700">those were recorded but suppressed nothing</strong>. See{' '}
            <Link href="/reports" className="font-medium underline">
              Reports
            </Link>
            .
          </>
        )}
        {sent >= 500 && bounces.hard / sent > 0.02 && (
          <>
            {' '}
            <AlertTriangle className="inline h-3 w-3 align-text-top text-amber-600" />{' '}
            <strong className="font-medium text-amber-800">
              A hard-bounce rate above 2% is where mailbox providers start throttling a sender.
            </strong>{' '}
            Clean the list before the next campaign.
          </>
        )}
      </span>
    </p>
  )
}

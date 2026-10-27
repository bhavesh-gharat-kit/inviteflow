import { ExternalLink, Info } from 'lucide-react'
import type { CampaignStats } from '@/lib/tracking/service'

const pct = (n: number, of: number) => (of > 0 ? `${((n / of) * 100).toFixed(of >= 1000 ? 1 : 0)}%` : '—')
const num = (n: number) => n.toLocaleString('en-IN')

/**
 * Engagement numbers for a sent campaign.
 *
 * The ordering is the message: clicks lead because a click is a person doing
 * something. Opens come last, labelled approximate, with the reasons stated —
 * an open rate shown without that caveat gets quoted as if it were true.
 */
export function CampaignStatsPanel({ stats, isTestMode }: { stats: CampaignStats; isTestMode: boolean }) {
  const { sent } = stats
  return (
    <section className="card space-y-4 p-5" aria-labelledby="engagement-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="engagement-heading" className="text-sm font-semibold text-slate-900">Engagement</h2>
        <p className="text-xs text-slate-500">Rates are of {num(sent)} sent. Bounces aren&apos;t known yet (phase 8), so &ldquo;sent&rdquo; is not &ldquo;delivered&rdquo;.</p>
      </div>

      {isTestMode && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Test-mode campaign: mail went to the test addresses, but these numbers are recorded against the intended recipients.
          Clicking Unsubscribe in a test email unsubscribes that real contact.
        </p>
      )}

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

function Stat({ label, value, sub, strong, muted }: { label: string; value: string; sub: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`rounded-lg border p-3 ${strong ? 'border-indigo-200 bg-indigo-50/50' : 'border-slate-200'}`}>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={`mt-0.5 text-2xl font-semibold tabular-nums ${muted ? 'text-slate-500' : 'text-slate-900'}`}>{value}</dd>
      <p className="mt-0.5 text-xs text-slate-500">{sub}</p>
    </div>
  )
}

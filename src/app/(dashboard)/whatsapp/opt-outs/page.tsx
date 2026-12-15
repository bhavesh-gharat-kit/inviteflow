import type { Metadata } from 'next'
import Link from 'next/link'
import { format } from 'date-fns'
import { Search } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { listOptOuts, optOutCounts } from '@/lib/whatsapp/optout'
import { getSetting } from '@/lib/settings'
import { firstParam } from '@/lib/utils'
import {
  WA_OPT_OUT_PAGE_SIZE,
  WA_OPT_OUT_REASONS,
  WA_OPT_OUT_REASON_LABELS,
  waOptOutListQuerySchema,
} from '@/lib/validation/whatsapp'
import { Pagination } from '@/components/ui/Pagination'
import { AddOptOutButton, RemoveOptOutButton } from '@/components/whatsapp/OptOutControls'

export const instant = false

export const metadata: Metadata = { title: 'WhatsApp opt-outs — InviteFlow' }

export default async function WaOptOutsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'whatsapp.write')
  const sp = await searchParams
  const query = waOptOutListQuerySchema.parse({ q: firstParam(sp.q), reason: firstParam(sp.reason), page: firstParam(sp.page) })

  const [{ optOuts, total, page, pageCount }, counts, keywords] = await Promise.all([
    listOptOuts(query, WA_OPT_OUT_PAGE_SIZE),
    optOutCounts(),
    getSetting('waOptOutKeywords'),
  ])

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">WhatsApp opt-outs</h1>
          <p className="mt-1 text-sm text-slate-600">
            Numbers no campaign will message. This list is checked when an audience is resolved <em>and</em> again as
            each message is about to be sent, so somebody who replies STOP mid-campaign is dropped from the rest of it
            rather than only from the next one.
          </p>
        </div>
        {canWrite && <AddOptOutButton />}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Tile label="Total" value={Object.values(counts).reduce((a, b) => a + b, 0)} />
        {WA_OPT_OUT_REASONS.map((r) => (
          <Tile key={r} label={WA_OPT_OUT_REASON_LABELS[r]} value={counts[r] ?? 0} />
        ))}
      </div>

      <div className="card p-4 text-sm text-slate-600">
        <strong className="text-slate-900">How a reply becomes an opt-out.</strong> An incoming message is treated as
        STOP when the whole message is one of these words, give or take politeness:{' '}
        <code className="rounded bg-slate-100 px-1 text-xs">{keywords}</code>. The whole message has to match, so
        &ldquo;non-stop flights to Dubai&rdquo; is not an opt-out — but &ldquo;please STOP&rdquo; is. The keywords are
        editable under <Link href="/settings" className="underline">Settings → WhatsApp sending</Link>.
      </div>

      <form method="get" className="card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-48 flex-1">
          <label htmlFor="q" className="field-label">Search</label>
          <input id="q" name="q" defaultValue={query.q} placeholder="Phone number" className="field-input" />
        </div>
        <div>
          <label htmlFor="reason" className="field-label">Reason</label>
          <select id="reason" name="reason" defaultValue={query.reason ?? ''} className="field-input">
            <option value="">Any</option>
            {WA_OPT_OUT_REASONS.map((r) => (
              <option key={r} value={r}>{WA_OPT_OUT_REASON_LABELS[r]}</option>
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
                <th className="px-4 py-3 font-medium">Number</th>
                <th className="px-4 py-3 font-medium">Reason</th>
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {optOuts.map((o) => (
                <tr key={o.id}>
                  <td className="px-4 py-3 font-mono text-slate-900">{o.phone}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        o.reason === 'STOP_REPLY'
                          ? 'bg-red-50 text-red-700'
                          : o.reason === 'UNDELIVERABLE'
                            ? 'bg-slate-100 text-slate-600'
                            : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {WA_OPT_OUT_REASON_LABELS[o.reason]}
                    </span>
                    {o.note && <p className="mt-1 text-xs text-slate-500">{o.note}</p>}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {format(o.createdAt, 'd MMM yyyy, HH:mm')}
                    {o.createdBy && <p className="text-xs text-slate-500">{o.createdBy.name}</p>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canWrite && <RemoveOptOutButton id={o.id} phone={o.phone} reason={o.reason} />}
                  </td>
                </tr>
              ))}
              {optOuts.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                    {query.q || query.reason ? 'No opt-outs match that.' : 'Nobody has opted out.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          basePath="/whatsapp/opt-outs"
          params={{ q: query.q, reason: query.reason }}
          page={page}
          pageCount={pageCount}
          total={total}
          pageSize={WA_OPT_OUT_PAGE_SIZE}
        />
      </div>
    </div>
  )
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="card p-3">
      <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</p>
      <p className="mt-0.5 text-xl font-semibold text-slate-900">{value.toLocaleString('en-IN')}</p>
    </div>
  )
}

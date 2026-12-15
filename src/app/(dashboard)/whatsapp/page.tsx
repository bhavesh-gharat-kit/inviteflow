// /whatsapp — the WhatsApp campaign list.
//
// Note on routing: /whatsapp/templates and /whatsapp/opt-outs are static
// segments and therefore win over /whatsapp/[id], which is how a campaign is
// opened. Campaign ids are cuids, so there is no collision to worry about.

import type { Metadata } from 'next'
import Link from 'next/link'
import { format } from 'date-fns'
import { MessageCircleOff, Plus, Search } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { listWaCampaigns, waHandedOver } from '@/lib/whatsapp/service'
import { getSetting } from '@/lib/settings'
import { firstParam } from '@/lib/utils'
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABELS } from '@/lib/validation/campaigns'
import { WA_CAMPAIGN_PAGE_SIZE, waCampaignListQuerySchema } from '@/lib/validation/whatsapp'
import { Pagination } from '@/components/ui/Pagination'
import { StatusBadge } from '@/components/campaigns/StatusBadge'
import { WaCampaignRowActions } from '@/components/whatsapp/WaCampaignRowActions'

export const instant = false

export const metadata: Metadata = { title: 'WhatsApp campaigns — InviteFlow' }

export default async function WhatsAppCampaignsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'whatsapp.write')
  const sp = await searchParams
  const query = waCampaignListQuerySchema.parse({ q: firstParam(sp.q), status: firstParam(sp.status), page: firstParam(sp.page) })

  const [{ campaigns, total, page, pageCount }, enabled, testMode] = await Promise.all([
    listWaCampaigns(query),
    getSetting('waEnabled'),
    getSetting('waTestMode'),
  ])

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">WhatsApp campaigns</h1>
          <p className="mt-1 text-sm text-slate-600">
            One Meta-approved template plus one or more lists. Nothing sends until the preview screen and the typed-count
            confirmation, and progress survives a restart because every recipient is its own queue row. Delivery and read
            receipts arrive over the webhook after the queue is empty.
          </p>
        </div>
        {canWrite && (
          <Link href="/whatsapp/new" className="btn-primary shrink-0">
            <Plus className="h-4 w-4" />
            New campaign
          </Link>
        )}
      </div>

      {!enabled && (
        <div className="card flex gap-3 border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <MessageCircleOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <strong>WhatsApp is switched off.</strong> Campaigns can be drafted but not launched, and the runners skip
            the WhatsApp queue entirely. Turn it on under{' '}
            <Link href="/settings" className="underline">Settings → WhatsApp Cloud API</Link> once the credentials are in
            and a test message has arrived.
          </div>
        </div>
      )}
      {enabled && testMode && (
        <div className="card border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <strong>Test mode is on:</strong> every message goes to the configured test number, never the real audience.
        </div>
      )}

      <form method="get" className="card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-48 flex-1">
          <label htmlFor="q" className="field-label">Search</label>
          <input id="q" name="q" defaultValue={query.q} placeholder="Campaign name" className="field-input" />
        </div>
        <div>
          <label htmlFor="status" className="field-label">Status</label>
          <select id="status" name="status" defaultValue={query.status ?? ''} className="field-input">
            <option value="">Any</option>
            {CAMPAIGN_STATUSES.map((s) => (
              <option key={s} value={s}>{CAMPAIGN_STATUS_LABELS[s]}</option>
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
                <th className="px-4 py-3 font-medium">Campaign</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Progress</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {campaigns.map((c) => {
                const accepted = waHandedOver(c.counts)
                const done = accepted + c.counts.FAILED + c.counts.SKIPPED
                const queued = done + c.counts.PENDING + c.counts.CLAIMED
                const pct = queued === 0 ? 0 : Math.round((done / queued) * 100)
                const delivered = c.counts.DELIVERED + c.counts.READ
                return (
                  <tr key={c.id}>
                    <td className="px-4 py-3">
                      <Link href={`/whatsapp/${c.id}`} className="font-medium text-slate-900 hover:text-green-700">{c.name}</Link>
                      {c.isTestMode && (
                        <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">test mode</span>
                      )}
                      <p className="truncate text-xs text-slate-500">
                        {c.template.name} ({c.template.language}) · {c._count.lists} list{c._count.lists === 1 ? '' : 's'}
                        {c.template.status !== 'APPROVED' && (
                          <span className="text-amber-700"> · template {c.template.status.toLowerCase()}</span>
                        )}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={c.status} />
                      {c.status === 'SCHEDULED' && c.scheduledAt && (
                        <p className="mt-1 text-xs text-slate-500">{format(c.scheduledAt, 'd MMM, HH:mm')}</p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {queued === 0 ? (
                        <span className="text-slate-400">not launched</span>
                      ) : (
                        <>
                          <div className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-200">
                            <div className="h-full rounded-full bg-green-600" style={{ width: `${pct}%` }} />
                          </div>
                          <p className="mt-1 text-xs text-slate-600">
                            {accepted.toLocaleString('en-IN')} sent
                            {delivered > 0 && <span> · {delivered.toLocaleString('en-IN')} delivered</span>}
                            {c.counts.READ > 0 && <span> · {c.counts.READ.toLocaleString('en-IN')} read</span>}
                            {c.counts.FAILED > 0 && <span className="text-red-600"> · {c.counts.FAILED} failed</span>}
                            {(c.counts.PENDING + c.counts.CLAIMED) > 0 && (
                              <span> · {(c.counts.PENDING + c.counts.CLAIMED).toLocaleString('en-IN')} left</span>
                            )}
                          </p>
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {format(c.createdAt, 'd MMM yyyy')}
                      {c.createdBy && <p className="text-xs text-slate-500">{c.createdBy.name}</p>}
                    </td>
                    <td className="px-4 py-3">
                      <WaCampaignRowActions id={c.id} name={c.name} status={c.status} canWrite={canWrite} />
                    </td>
                  </tr>
                )
              })}
              {campaigns.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    {query.q || query.status ? 'No campaigns match that.' : 'No WhatsApp campaigns yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          basePath="/whatsapp"
          params={{ q: query.q, status: query.status }}
          page={page}
          pageCount={pageCount}
          total={total}
          pageSize={WA_CAMPAIGN_PAGE_SIZE}
        />
      </div>
    </div>
  )
}

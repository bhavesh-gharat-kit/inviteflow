import type { Metadata } from 'next'
import Link from 'next/link'
import { format } from 'date-fns'
import { AlertTriangle, Plus, Search } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { listWaTemplates, templateProblems } from '@/lib/whatsapp/templates'
import { firstParam } from '@/lib/utils'
import {
  WA_TEMPLATE_PAGE_SIZE,
  WA_TEMPLATE_STATUSES,
  WA_TEMPLATE_STATUS_LABELS,
  waTemplateListQuerySchema,
} from '@/lib/validation/whatsapp'
import { Pagination } from '@/components/ui/Pagination'
import { WaTemplateStatusBadge } from '@/components/whatsapp/WaTemplateStatusBadge'
import { SyncTemplatesButton } from '@/components/whatsapp/SyncTemplatesButton'

export const instant = false

export const metadata: Metadata = { title: 'WhatsApp templates — InviteFlow' }

export default async function WaTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'whatsapp.write')
  const sp = await searchParams
  const query = waTemplateListQuerySchema.parse({ q: firstParam(sp.q), status: firstParam(sp.status), page: firstParam(sp.page) })
  const { templates, total, page, pageCount } = await listWaTemplates(query)

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">WhatsApp templates</h1>
          <p className="mt-1 text-sm text-slate-600">
            Meta owns these: a marketing message has to use a template Meta has approved, and approval, pausing and
            disabling all happen there. Syncing is how this app finds out. What belongs to InviteFlow is the parameter
            mapping — what fills {'{{1}}'}, {'{{2}}'} for each recipient.
          </p>
        </div>
        <div className="flex gap-2">
          {canWrite && <SyncTemplatesButton />}
          {canWrite && (
            <Link href="/whatsapp/templates/new" className="btn-primary shrink-0">
              <Plus className="h-4 w-4" />
              New template
            </Link>
          )}
        </div>
      </div>

      <form method="get" className="card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-48 flex-1">
          <label htmlFor="q" className="field-label">Search</label>
          <input id="q" name="q" defaultValue={query.q} placeholder="Name or body text" className="field-input" />
        </div>
        <div>
          <label htmlFor="status" className="field-label">Status</label>
          <select id="status" name="status" defaultValue={query.status ?? ''} className="field-input">
            <option value="">Any</option>
            {WA_TEMPLATE_STATUSES.map((s) => (
              <option key={s} value={s}>{WA_TEMPLATE_STATUS_LABELS[s]}</option>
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
                <th className="px-4 py-3 font-medium">Template</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Parameters</th>
                <th className="px-4 py-3 font-medium">Synced</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {templates.map((t) => {
                // A template whose mapping does not match its body cannot be
                // sent, and that is worth seeing in the list rather than only
                // on the launch screen.
                const problems = templateProblems({
                  bodyText: t.bodyText,
                  headerFormat: t.headerFormat,
                  headerText: null,
                  paramMap: t.paramMap,
                  headerParamMap: [],
                })
                const certain = problems.filter((p) => p.kind !== 'no_fallback')
                return (
                  <tr key={t.id}>
                    <td className="px-4 py-3">
                      <Link href={`/whatsapp/templates/${t.id}`} className="font-medium text-slate-900 hover:text-green-700">
                        {t.name}
                      </Link>
                      <span className="ml-2 text-xs text-slate-500">{t.language}</span>
                      <p className="max-w-md truncate text-xs text-slate-500">{t.bodyText}</p>
                      {t.rejectedReason && <p className="text-xs text-red-600">Rejected: {t.rejectedReason}</p>}
                    </td>
                    <td className="px-4 py-3">
                      <WaTemplateStatusBadge status={t.status} />
                      <p className="mt-1 text-xs text-slate-500">
                        {t.category.toLowerCase()}
                        {t.qualityScore && (
                          <span className={t.qualityScore.toUpperCase() === 'RED' ? ' text-red-600' : ''}>
                            {' '}· quality {t.qualityScore.toLowerCase()}
                          </span>
                        )}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      {certain.length > 0 ? (
                        <span className="inline-flex items-center gap-1 text-xs text-red-600">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {certain[0].kind === 'count' ? 'mapping does not match' : 'incomplete mapping'}
                        </span>
                      ) : problems.length > 0 ? (
                        <span className="inline-flex items-center gap-1 text-xs text-amber-700">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {problems.length} without a fallback
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500">
                          {Array.isArray(t.paramMap) ? t.paramMap.length : 0} mapped
                        </span>
                      )}
                      {t._count.campaigns > 0 && (
                        <p className="text-xs text-slate-400">
                          used by {t._count.campaigns} campaign{t._count.campaigns === 1 ? '' : 's'}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {t.syncedAt ? format(t.syncedAt, 'd MMM, HH:mm') : <span className="text-amber-700">never</span>}
                    </td>
                  </tr>
                )
              })}
              {templates.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                    {query.q || query.status
                      ? 'No templates match that.'
                      : 'No templates yet. Sync to pull in the ones already approved at Meta, or draft a new one here.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          basePath="/whatsapp/templates"
          params={{ q: query.q, status: query.status }}
          page={page}
          pageCount={pageCount}
          total={total}
          pageSize={WA_TEMPLATE_PAGE_SIZE}
        />
      </div>
    </div>
  )
}

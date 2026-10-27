import type { Metadata } from 'next'
import { format } from 'date-fns'
import { Search } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { listSuppressions } from '@/lib/sending/suppression'
import { firstParam } from '@/lib/utils'
import { SUPPRESSION_PAGE_SIZE, SUPPRESSION_REASONS, SUPPRESSION_REASON_LABELS, suppressionQuerySchema } from '@/lib/validation/lists'
import { Pagination } from '@/components/ui/Pagination'
import { AddSuppressionButton } from '@/components/suppression/AddSuppressionButton'
import { RemoveSuppressionButton } from '@/components/suppression/RemoveSuppressionButton'

export const instant = false

export const metadata: Metadata = { title: 'Suppression — InviteFlow' }

export default async function SuppressionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'contacts.write')

  const sp = await searchParams
  const query = suppressionQuerySchema.parse({ q: firstParam(sp.q), reason: firstParam(sp.reason), page: firstParam(sp.page) })
  const { rows, total, page, pageCount } = await listSuppressions(query)

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Suppression list</h1>
          <p className="mt-1 text-sm text-slate-600">
            Addresses that must never be mailed. Checked before every send, and skipped by every import.
          </p>
        </div>
        {canWrite && <AddSuppressionButton />}
      </div>

      <form method="get" className="card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-56 flex-1">
          <label htmlFor="q" className="field-label">Search</label>
          <input id="q" name="q" defaultValue={query.q} placeholder="Email or note" className="field-input" />
        </div>
        <div>
          <label htmlFor="reason" className="field-label">Reason</label>
          <select id="reason" name="reason" defaultValue={query.reason ?? ''} className="field-input">
            <option value="">All reasons</option>
            {SUPPRESSION_REASONS.map((r) => (
              <option key={r} value={r}>{SUPPRESSION_REASON_LABELS[r]}</option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn-primary">
          <Search className="h-4 w-4" />
          Filter
        </button>
      </form>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Address</th>
                <th className="px-4 py-3 font-medium">Reason</th>
                <th className="px-4 py-3 font-medium">Note</th>
                <th className="px-4 py-3 font-medium">Added</th>
                {canWrite && <th className="px-4 py-3" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-3 font-medium text-slate-900">{s.email}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{SUPPRESSION_REASON_LABELS[s.reason]}</span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{s.note ?? <span className="text-slate-400">—</span>}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {format(s.createdAt, 'd MMM yyyy, HH:mm')}
                    {s.createdBy && <p className="text-xs text-slate-500">by {s.createdBy.name}</p>}
                  </td>
                  {canWrite && (
                    <td className="px-4 py-3 text-right">
                      <RemoveSuppressionButton id={s.id} email={s.email} reason={s.reason} />
                    </td>
                  )}
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    {query.q || query.reason ? 'Nothing matches these filters.' : 'No suppressed addresses.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination basePath="/suppression" params={{ q: query.q, reason: query.reason }} page={page} pageCount={pageCount} total={total} pageSize={SUPPRESSION_PAGE_SIZE} />
      </div>
    </div>
  )
}

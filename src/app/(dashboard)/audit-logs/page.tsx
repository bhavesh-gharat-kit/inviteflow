import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { format } from 'date-fns'
import { Search } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { AUDIT_PAGE_SIZE, listAuditFilterOptions, listAuditLogs } from '@/lib/audit-query'
import { firstParam } from '@/lib/utils'
import { auditListQuerySchema } from '@/lib/validation/audit'
import { Pagination } from '@/components/ui/Pagination'

// Session-derived: nothing to prerender (see the dashboard page).
export const instant = false

export const metadata: Metadata = { title: 'Audit log — InviteFlow' }

export default async function AuditLogsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const me = await getSessionUser()
  if (!me || !can(me.role, 'audit.read')) redirect('/forbidden')

  const sp = await searchParams
  const query = auditListQuerySchema.parse({
    action: firstParam(sp.action),
    userId: firstParam(sp.userId),
    from: firstParam(sp.from),
    to: firstParam(sp.to),
    page: firstParam(sp.page),
  })
  const [{ logs, total, page, pageCount }, options] = await Promise.all([
    listAuditLogs(query),
    listAuditFilterOptions(),
  ])

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Audit log</h1>
        <p className="mt-1 text-sm text-slate-600">Every sign-in and every change, newest first.</p>
      </div>

      <form method="get" className="card flex flex-wrap items-end gap-3 p-4">
        <div>
          <label htmlFor="action" className="field-label">
            Action
          </label>
          <select id="action" name="action" defaultValue={query.action ?? ''} className="field-input">
            <option value="">All actions</option>
            {options.actions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="userId" className="field-label">
            User
          </label>
          <select id="userId" name="userId" defaultValue={query.userId ?? ''} className="field-input">
            <option value="">Anyone</option>
            {options.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.email})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="from" className="field-label">
            From
          </label>
          <input id="from" name="from" type="date" defaultValue={query.from} className="field-input" />
        </div>
        <div>
          <label htmlFor="to" className="field-label">
            To
          </label>
          <input id="to" name="to" type="date" defaultValue={query.to} className="field-input" />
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
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Action</th>
                <th className="px-4 py-3 font-medium">User</th>
                <th className="px-4 py-3 font-medium">Target</th>
                <th className="px-4 py-3 font-medium">Details</th>
                <th className="px-4 py-3 font-medium">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top">
              {logs.map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-600">{format(log.createdAt, 'd MMM yyyy, HH:mm:ss')}</td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-900">{log.action}</td>
                  <td className="px-4 py-3 text-slate-700">
                    {log.user ? (
                      <>
                        {log.user.name}
                        <p className="text-xs text-slate-500">{log.user.email}</p>
                      </>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {log.entity ? `${log.entity}${log.entityId ? ` · ${log.entityId.slice(0, 8)}…` : ''}` : '—'}
                  </td>
                  <td className="max-w-xs px-4 py-3 font-mono text-xs break-words text-slate-500">
                    {log.meta ? JSON.stringify(log.meta) : ''}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">{log.ip ?? '—'}</td>
                </tr>
              ))}
              {logs.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    No entries match these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          basePath="/audit-logs"
          params={{ action: query.action, userId: query.userId, from: query.from, to: query.to }}
          page={page}
          pageCount={pageCount}
          total={total}
          pageSize={AUDIT_PAGE_SIZE}
        />
      </div>
    </div>
  )
}

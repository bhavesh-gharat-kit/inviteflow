import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { format } from 'date-fns'
import { Search } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { listUsers, USER_PAGE_SIZE } from '@/lib/users'
import { firstParam } from '@/lib/utils'
import { ROLE_OPTIONS, USER_STATUSES, userListQuerySchema } from '@/lib/validation/users'
import { Pagination } from '@/components/ui/Pagination'
import { NewUserButton } from '@/components/users/NewUserButton'
import { UserRowActions } from '@/components/users/UserRowActions'

// Session-derived: nothing to prerender (see the dashboard page).
export const instant = false

export const metadata: Metadata = { title: 'Users — InviteFlow' }

const STATUS_STYLE = {
  ACTIVE: 'bg-green-50 text-green-700',
  INACTIVE: 'bg-slate-100 text-slate-600',
  LOCKED: 'bg-amber-50 text-amber-700',
} as const

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  // The proxy checks the (possibly stale) JWT; this checks the live role.
  const me = await getSessionUser()
  if (!me || !can(me.role, 'users.manage')) redirect('/forbidden')

  const sp = await searchParams
  const query = userListQuerySchema.parse({
    q: firstParam(sp.q),
    role: firstParam(sp.role),
    status: firstParam(sp.status),
    page: firstParam(sp.page),
  })
  const { users, total, page, pageCount } = await listUsers(query)

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Users</h1>
          <p className="mt-1 text-sm text-slate-600">Create and manage team accounts and their roles.</p>
        </div>
        <NewUserButton />
      </div>

      <form method="get" className="card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-56 flex-1">
          <label htmlFor="q" className="field-label">
            Search
          </label>
          <input id="q" name="q" defaultValue={query.q} placeholder="Name or email" className="field-input" />
        </div>
        <div>
          <label htmlFor="role" className="field-label">
            Role
          </label>
          <select id="role" name="role" defaultValue={query.role ?? ''} className="field-input">
            <option value="">All roles</option>
            {ROLE_OPTIONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="status" className="field-label">
            Status
          </label>
          <select id="status" name="status" defaultValue={query.status ?? ''} className="field-input">
            <option value="">All statuses</option>
            {USER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.charAt(0) + s.slice(1).toLowerCase()}
              </option>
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
                <th className="px-4 py-3 font-medium">User</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Last sign-in</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-900">
                      {u.name}
                      {u.id === me.id && <span className="ml-2 text-xs font-normal text-slate-500">(you)</span>}
                    </p>
                    <p className="text-xs text-slate-500">{u.email}</p>
                  </td>
                  <td className="px-4 py-3 text-slate-700">{ROLE_OPTIONS.find((r) => r.value === u.role)?.label}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[u.status]}`}>
                      {u.status.charAt(0) + u.status.slice(1).toLowerCase()}
                    </span>
                    {u.status === 'LOCKED' && u.lockedUntil && (
                      <p className="mt-1 text-xs text-slate-500">until {format(u.lockedUntil, 'd MMM, HH:mm')}</p>
                    )}
                    {u.forcePasswordChange && <p className="mt-1 text-xs text-slate-500">Temp password pending</p>}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {u.lastLoginAt ? format(u.lastLoginAt, 'd MMM yyyy, HH:mm') : 'Never'}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{format(u.createdAt, 'd MMM yyyy')}</td>
                  <td className="px-4 py-3">
                    <UserRowActions
                      isSelf={u.id === me.id}
                      user={{ id: u.id, email: u.email, name: u.name, role: u.role, status: u.status }}
                    />
                  </td>
                </tr>
              ))}
              {users.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    No users match these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          basePath="/users"
          params={{ q: query.q, role: query.role, status: query.status }}
          page={page}
          pageCount={pageCount}
          total={total}
          pageSize={USER_PAGE_SIZE}
        />
      </div>
    </div>
  )
}

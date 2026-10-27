import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Search } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { getList, listMembers } from '@/lib/contacts/lists'
import { firstParam } from '@/lib/utils'
import { LIST_PAGE_SIZE, listMembersQuerySchema } from '@/lib/validation/lists'
import { Pagination } from '@/components/ui/Pagination'
import { ListActions } from '@/components/lists/ListActions'
import { AddContactsPanel } from '@/components/lists/AddContactsPanel'
import { RemoveMemberButton } from '@/components/lists/RemoveMemberButton'

export const instant = false

export const metadata: Metadata = { title: 'List — InviteFlow' }

export default async function ListPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'contacts.write')

  const list = await getList(id)
  if (!list) notFound()

  const sp = await searchParams
  const query = listMembersQuerySchema.parse({ q: firstParam(sp.q), page: firstParam(sp.page) })
  const { members, total, page, pageCount } = await listMembers(id, query)

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Link href="/lists" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" />
        All lists
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{list.name}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {list.memberCount.toLocaleString()} {list.memberCount === 1 ? 'member' : 'members'}
            {list.description && ` · ${list.description}`}
          </p>
        </div>
        <ListActions list={list} canWrite={canWrite} redirectAfterDelete labels />
      </div>

      {canWrite && <AddContactsPanel listId={id} />}

      <form method="get" className="card flex items-end gap-3 p-4">
        <div className="flex-1">
          <label htmlFor="q" className="field-label">Search members</label>
          <input id="q" name="q" defaultValue={query.q} placeholder="Email, name or organisation" className="field-input" />
        </div>
        <button type="submit" className="btn-primary">
          <Search className="h-4 w-4" />
          Search
        </button>
      </form>

      <div className="card overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-3 font-medium">Contact</th>
              <th className="px-4 py-3 font-medium">Email</th>
              <th className="px-4 py-3 font-medium">Location</th>
              {canWrite && <th className="px-4 py-3" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {members.map(({ contact: c }) => (
              <tr key={c.id}>
                <td className="px-4 py-3">
                  <Link href={`/contacts/${c.id}`} className="font-medium text-slate-900 hover:text-indigo-700">
                    {c.organisation ?? c.name ?? c.email ?? 'Unnamed'}
                  </Link>
                </td>
                <td className="px-4 py-3 text-slate-700">{c.email ?? <span className="text-slate-400">—</span>}</td>
                <td className="px-4 py-3 text-slate-700">{[c.city, c.state].filter(Boolean).join(', ') || <span className="text-slate-400">—</span>}</td>
                {canWrite && (
                  <td className="px-4 py-3 text-right">
                    <RemoveMemberButton listId={id} contactId={c.id} label={c.organisation ?? c.email ?? 'contact'} />
                  </td>
                )}
              </tr>
            ))}
            {members.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                  {query.q ? 'No members match that search.' : 'This list is empty.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <Pagination basePath={`/lists/${id}`} params={{ q: query.q }} page={page} pageCount={pageCount} total={total} pageSize={LIST_PAGE_SIZE} />
      </div>
    </div>
  )
}

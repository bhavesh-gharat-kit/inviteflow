import type { Metadata } from 'next'
import Link from 'next/link'
import { format } from 'date-fns'
import { can, getSessionUser } from '@/lib/rbac'
import { listLists } from '@/lib/contacts/lists'
import { NewListButton } from '@/components/lists/NewListButton'
import { ListActions } from '@/components/lists/ListActions'

export const instant = false

export const metadata: Metadata = { title: 'Lists — InviteFlow' }

export default async function ListsPage() {
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'contacts.write')
  const lists = await listLists()

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Lists</h1>
          <p className="mt-1 text-sm text-slate-600">Audiences for campaigns. A contact can be on any number of lists.</p>
        </div>
        {canWrite && <NewListButton />}
      </div>

      <div className="card overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-3 font-medium">List</th>
              <th className="px-4 py-3 text-right font-medium">Members</th>
              <th className="px-4 py-3 font-medium">Created</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lists.map((l) => (
              <tr key={l.id}>
                <td className="px-4 py-3">
                  <Link href={`/lists/${l.id}`} className="font-medium text-slate-900 hover:text-indigo-700">{l.name}</Link>
                  {l.description && <p className="text-xs text-slate-500">{l.description}</p>}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-slate-700">{l.memberCount.toLocaleString()}</td>
                <td className="px-4 py-3 text-slate-600">{format(l.createdAt, 'd MMM yyyy')}</td>
                <td className="px-4 py-3">
                  <ListActions list={l} canWrite={canWrite} />
                </td>
              </tr>
            ))}
            {lists.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-slate-500">No lists yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

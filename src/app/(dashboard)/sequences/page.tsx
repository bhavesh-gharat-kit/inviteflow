import type { Metadata } from 'next'
import Link from 'next/link'
import { Plus, Search } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { listSequences } from '@/lib/sequences/service'
import { firstParam } from '@/lib/utils'
import { SEQUENCE_PAGE_SIZE, sequenceListQuerySchema } from '@/lib/validation/sequences'
import { Pagination } from '@/components/ui/Pagination'

export const instant = false

export const metadata: Metadata = { title: 'Follow-ups — InviteFlow' }

export default async function SequencesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'campaigns.write')
  const sp = await searchParams
  const query = sequenceListQuerySchema.parse({ q: firstParam(sp.q), page: firstParam(sp.page) })
  const { sequences, total, page, pageCount } = await listSequences(query)

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Follow-ups</h1>
          <p className="mt-1 text-sm text-slate-600">
            Automatic reminders — &ldquo;nudge everyone who hasn&rsquo;t responded after 3 days&rdquo;. A sequence only
            queues mail; the normal sender delivers it, with quiet hours and the throttle. Anyone who unsubscribes or
            responds is dropped.
          </p>
        </div>
        {canWrite && (
          <Link href="/sequences/new" className="btn-primary shrink-0">
            <Plus className="h-4 w-4" />
            New sequence
          </Link>
        )}
      </div>

      <form method="get" className="card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-48 flex-1">
          <label htmlFor="q" className="field-label">Search</label>
          <input id="q" name="q" defaultValue={query.q} placeholder="Sequence name" className="field-input" />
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
                <th className="px-4 py-3 font-medium">Sequence</th>
                <th className="px-4 py-3 font-medium">Follows</th>
                <th className="px-4 py-3 font-medium">Steps</th>
                <th className="px-4 py-3 font-medium">Enrolled</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sequences.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-3">
                    <Link href={`/sequences/${s.id}`} className="font-medium text-slate-900 hover:text-indigo-700">{s.name}</Link>
                    {s.event && <p className="truncate text-xs text-slate-500">Event: {s.event.name}</p>}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{s.campaign ? s.campaign.name : <span className="text-slate-400">enrol by hand</span>}</td>
                  <td className="px-4 py-3 text-slate-600">{s._count.steps} · max {s.maxFollowUps}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {s.enrolments.active} active
                    <span className="text-slate-400"> · {s.enrolments.stopped} stopped</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.isActive ? 'bg-green-50 text-green-700' : 'bg-slate-100 text-slate-600'}`}>
                      {s.isActive ? 'On' : 'Off'}
                    </span>
                  </td>
                </tr>
              ))}
              {sequences.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">{query.q ? 'No sequences match that.' : 'No sequences yet.'}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination basePath="/sequences" params={{ q: query.q }} page={page} pageCount={pageCount} total={total} pageSize={SEQUENCE_PAGE_SIZE} />
      </div>
    </div>
  )
}

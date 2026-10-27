import type { Metadata } from 'next'
import Link from 'next/link'
import { format } from 'date-fns'
import { Plus, Search } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { listTemplates } from '@/lib/templates/service'
import { firstParam } from '@/lib/utils'
import { TEMPLATE_PAGE_SIZE, templateListQuerySchema } from '@/lib/validation/templates'
import { Pagination } from '@/components/ui/Pagination'
import { TemplateRowActions } from '@/components/templates/TemplateRowActions'

export const instant = false

export const metadata: Metadata = { title: 'Templates — InviteFlow' }

export default async function TemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'templates.write')
  const sp = await searchParams
  const query = templateListQuerySchema.parse({ q: firstParam(sp.q), page: firstParam(sp.page) })
  const { templates, total, page, pageCount } = await listTemplates(query)

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Templates</h1>
          <p className="mt-1 text-sm text-slate-600">
            Reusable emails with merge tags, rendered per recipient at send time. A bilingual email is one template holding both languages.
          </p>
        </div>
        {canWrite && (
          <Link href="/templates/new" className="btn-primary">
            <Plus className="h-4 w-4" />
            New template
          </Link>
        )}
      </div>

      <form method="get" className="card flex items-end gap-3 p-4">
        <div className="flex-1">
          <label htmlFor="q" className="field-label">Search</label>
          <input id="q" name="q" defaultValue={query.q} placeholder="Name or subject" className="field-input" />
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
                <th className="px-4 py-3 font-medium">Merge tags</th>
                <th className="px-4 py-3 font-medium">Updated</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {templates.map((t) => {
                const vars = t.variables as string[]
                return (
                  <tr key={t.id}>
                    <td className="px-4 py-3">
                      <Link href={`/templates/${t.id}`} className="font-medium text-slate-900 hover:text-indigo-700">{t.name}</Link>
                      {t.isBilingual && <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">हिन्दी + English</span>}
                      <p className="max-w-md truncate text-xs text-slate-500">{t.subject}</p>
                    </td>
                    <td className="max-w-xs px-4 py-3 text-xs text-slate-600">
                      {vars.length ? vars.map((v) => v.replace(/^contact\./, '')).join(', ') : <span className="text-slate-400">none</span>}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {format(t.updatedAt, 'd MMM yyyy, HH:mm')}
                      <p className="text-xs text-slate-500">v{t.version}{t.updatedBy && ` · ${t.updatedBy.name}`}</p>
                    </td>
                    <td className="px-4 py-3">
                      <TemplateRowActions id={t.id} name={t.name} canWrite={canWrite} />
                    </td>
                  </tr>
                )
              })}
              {templates.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                    {query.q ? 'No templates match that search.' : 'No templates yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination basePath="/templates" params={{ q: query.q }} page={page} pageCount={pageCount} total={total} pageSize={TEMPLATE_PAGE_SIZE} />
      </div>
    </div>
  )
}

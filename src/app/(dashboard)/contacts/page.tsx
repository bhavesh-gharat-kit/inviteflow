import type { Metadata } from 'next'
import Link from 'next/link'
import { Download, Search } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { CONTACT_PAGE_SIZE, contactFilterOptions, listContacts } from '@/lib/contacts/service'
import { firstParam } from '@/lib/utils'
import { contactFilterSchema, contactListQuerySchema } from '@/lib/validation/contacts'
import { Pagination } from '@/components/ui/Pagination'
import { NewContactButton } from '@/components/contacts/NewContactButton'
import { AddToListControl } from '@/components/contacts/AddToListControl'

export const instant = false

export const metadata: Metadata = { title: 'Contacts — InviteFlow' }

export default async function ContactsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'contacts.write')

  const sp = await searchParams
  const query = contactListQuerySchema.parse({
    q: firstParam(sp.q),
    state: firstParam(sp.state),
    city: firstParam(sp.city),
    type: firstParam(sp.type),
    source: firstParam(sp.source),
    list: firstParam(sp.list),
    email: firstParam(sp.email),
    status: firstParam(sp.status),
    page: firstParam(sp.page),
  })
  const filter = contactFilterSchema.parse(query) // same query minus paging
  const [{ contacts, total, page, pageCount }, options] = await Promise.all([listContacts(query), contactFilterOptions()])

  const params = Object.fromEntries(Object.entries(filter).map(([k, v]) => [k, v ? String(v) : undefined]))
  const filtered = Object.values(filter).some(Boolean)
  const exportHref = `/api/contacts/export?${new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (v ? [[k, v]] : []))).toString()}`

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Contacts</h1>
          <p className="mt-1 text-sm text-slate-600">Everyone you might mail. {total.toLocaleString()} {filtered ? 'match these filters' : 'in total'}.</p>
        </div>
        <div className="flex gap-2">
          <a href={exportHref} className="btn-secondary">
            <Download className="h-4 w-4" />
            Export CSV
          </a>
          {canWrite && <NewContactButton />}
        </div>
      </div>

      <form method="get" className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label htmlFor="q" className="field-label">Search</label>
          <input id="q" name="q" defaultValue={query.q} placeholder="Email, name, organisation, phone, website" className="field-input" />
        </div>
        <Select id="state" label="State" value={query.state} options={options.states} />
        <div>
          <label htmlFor="city" className="field-label">City</label>
          <input id="city" name="city" defaultValue={query.city} className="field-input" />
        </div>
        <Select id="type" label="Type" value={query.type} options={options.types} />
        <Select id="source" label="Source" value={query.source} options={options.sources} />
        <div>
          <label htmlFor="list" className="field-label">List</label>
          <select id="list" name="list" defaultValue={query.list ?? ''} className="field-input">
            <option value="">Any</option>
            {options.lists.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="email" className="field-label">Email address</label>
          <select id="email" name="email" defaultValue={query.email ?? ''} className="field-input">
            <option value="">Any</option>
            <option value="has">Has an email</option>
            <option value="none">No email</option>
          </select>
        </div>
        <div>
          <label htmlFor="status" className="field-label">Status</label>
          <select id="status" name="status" defaultValue={query.status ?? ''} className="field-input">
            <option value="">Any</option>
            <option value="ACTIVE">Active</option>
            <option value="ARCHIVED">Archived</option>
          </select>
        </div>
        <div className="flex items-end gap-2 lg:col-span-4">
          <button type="submit" className="btn-primary">
            <Search className="h-4 w-4" />
            Filter
          </button>
          {filtered && (
            <Link href="/contacts" className="btn-secondary">Clear</Link>
          )}
          {canWrite && filtered && total > 0 && (
            <div className="ml-auto">
              <AddToListControl lists={options.lists} filter={filter} matchCount={total} />
            </div>
          )}
        </div>
      </form>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Contact</th>
                <th className="px-4 py-3 font-medium">Email</th>
                <th className="px-4 py-3 font-medium">Phone</th>
                <th className="px-4 py-3 font-medium">Location</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Lists</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {contacts.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3">
                    <Link href={`/contacts/${c.id}`} className="font-medium text-slate-900 hover:text-indigo-700">
                      {c.organisation ?? c.name ?? c.email ?? 'Unnamed'}
                    </Link>
                    {c.organisation && c.name && <p className="text-xs text-slate-500">{c.name}</p>}
                    {c.status === 'ARCHIVED' && <span className="mt-1 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">Archived</span>}
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {c.email ? (
                      <>
                        {c.email}
                        {c.suppressed && <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">Suppressed</span>}
                      </>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-700">{c.phone ?? <span className="text-slate-400">—</span>}</td>
                  <td className="px-4 py-3 text-slate-700">{[c.city, c.state].filter(Boolean).join(', ') || <span className="text-slate-400">—</span>}</td>
                  <td className="px-4 py-3 text-slate-700">{c.type ?? <span className="text-slate-400">—</span>}</td>
                  <td className="px-4 py-3 text-slate-700">{c._count.memberships}</td>
                </tr>
              ))}
              {contacts.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    {filtered ? 'No contacts match these filters.' : 'No contacts yet — add one, or use Import to load a file.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination basePath="/contacts" params={params} page={page} pageCount={pageCount} total={total} pageSize={CONTACT_PAGE_SIZE} />
      </div>
    </div>
  )
}

function Select({ id, label, value, options }: { id: string; label: string; value?: string; options: string[] }) {
  return (
    <div>
      <label htmlFor={id} className="field-label">{label}</label>
      <select id={id} name={id} defaultValue={value ?? ''} className="field-input">
        <option value="">Any</option>
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    </div>
  )
}

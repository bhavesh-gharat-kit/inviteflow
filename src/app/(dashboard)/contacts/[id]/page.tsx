import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { format } from 'date-fns'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { getContact } from '@/lib/contacts/service'
import { listLists } from '@/lib/contacts/lists'
import { SUPPRESSION_REASON_LABELS } from '@/lib/validation/lists'
import { ContactDetailActions } from '@/components/contacts/ContactDetailActions'
import { AddToListControl } from '@/components/contacts/AddToListControl'

export const instant = false

export const metadata: Metadata = { title: 'Contact — InviteFlow' }

export default async function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const me = await getSessionUser()
  const canWrite = can(me?.role, 'contacts.write')

  const found = await getContact(id)
  if (!found) notFound()
  const { contact, suppression } = found
  const lists = canWrite ? await listLists() : []
  const memberOf = new Set(contact.memberships.map((m) => m.listId))
  const custom = (contact.customFields ?? {}) as Record<string, string>

  const fields: [string, string | null][] = [
    ['Email', contact.email],
    ['Contact name', contact.name],
    ['Organisation', contact.organisation],
    ['Phone', contact.phone],
    ['City', contact.city],
    ['State', contact.state],
    ['Type', contact.type],
    ['Website', contact.website],
    ['Source', contact.source],
  ]

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href="/contacts" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" />
        All contacts
      </Link>

      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{contact.organisation ?? contact.name ?? contact.email ?? 'Unnamed contact'}</h1>
          <p className="mt-1 text-sm text-slate-600">
            Added {format(contact.createdAt, 'd MMM yyyy, HH:mm')}
            {contact.importBatch && (
              <>
                {' '}via import{' '}
                <Link href={`/import/${contact.importBatch.id}`} className="text-indigo-600 hover:underline">
                  {contact.importBatch.filename}
                </Link>
              </>
            )}
            {contact.status === 'ARCHIVED' && ' · Archived'}
          </p>
        </div>
        {canWrite && (
          <ContactDetailActions
            canSuppress={!suppression}
            contact={{
              id: contact.id,
              email: contact.email,
              name: contact.name,
              organisation: contact.organisation,
              phone: contact.phone,
              city: contact.city,
              state: contact.state,
              type: contact.type,
              website: contact.website,
              source: contact.source,
              status: contact.status,
              customFields: contact.customFields ? custom : null,
            }}
          />
        )}
      </div>

      <section className="card p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Suppression</h2>
        {suppression ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <p className="font-medium">
              Suppressed — {SUPPRESSION_REASON_LABELS[suppression.reason]}, {format(suppression.createdAt, 'd MMM yyyy, HH:mm')}
            </p>
            {suppression.note && <p className="mt-1">{suppression.note}</p>}
            <p className="mt-1 text-xs">This address is excluded from every send and skipped by imports. <Link href="/suppression" className="underline">Manage</Link></p>
          </div>
        ) : contact.email ? (
          <p className="text-sm text-slate-600">Not suppressed — this address can be mailed.</p>
        ) : (
          <p className="text-sm text-slate-600">No email address on file, so there is nothing to mail (or suppress).</p>
        )}
      </section>

      <section className="card p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Details</h2>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {fields.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs font-medium text-slate-500">{label}</dt>
              <dd className="mt-0.5 break-words text-slate-900">{value ?? <span className="text-slate-400">—</span>}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="card p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Custom fields</h2>
        {Object.keys(custom).length ? (
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            {Object.entries(custom).map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs font-medium text-slate-500">{k}</dt>
                <dd className="mt-0.5 break-words text-slate-900">{v}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-slate-500">None.</p>
        )}
      </section>

      <section className="card p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900">Lists ({contact.memberships.length})</h2>
          {canWrite && <AddToListControl lists={lists.filter((l) => !memberOf.has(l.id))} contactId={contact.id} />}
        </div>
        {contact.memberships.length ? (
          <ul className="divide-y divide-slate-100 text-sm">
            {contact.memberships.map((m) => (
              <li key={m.listId} className="flex items-center justify-between py-2">
                <Link href={`/lists/${m.listId}`} className="font-medium text-indigo-600 hover:underline">{m.list.name}</Link>
                <span className="text-xs text-slate-500">added {format(m.addedAt, 'd MMM yyyy')}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">Not on any list.</p>
        )}
      </section>
    </div>
  )
}

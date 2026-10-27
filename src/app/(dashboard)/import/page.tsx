import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { can, getSessionUser } from '@/lib/rbac'
import { format } from 'date-fns'
import { Upload } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { UndoImportButton } from '@/components/import/UndoImportButton'

export const instant = false

export const metadata: Metadata = { title: 'Import — InviteFlow' }

const STATUS_STYLE = {
  UPLOADED: 'bg-slate-100 text-slate-700',
  IMPORTING: 'bg-blue-50 text-blue-700',
  COMPLETED: 'bg-green-50 text-green-700',
  FAILED: 'bg-red-50 text-red-700',
  UNDONE: 'bg-amber-50 text-amber-700',
} as const

export default async function ImportPage() {
  // The proxy only knows the JWT; this checks the live role (same pattern as /users).
  const me = await getSessionUser()
  if (!me || !can(me.role, 'contacts.write')) redirect('/forbidden')

  const batches = await prisma.importBatch.findMany({
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: { createdBy: { select: { name: true } }, list: { select: { id: true, name: true } } },
  })

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Import</h1>
          <p className="mt-1 text-sm text-slate-600">Load contacts from a CSV or XLSX file. Every import can be undone.</p>
        </div>
        <Link href="/import/new" className="btn-primary">
          <Upload className="h-4 w-4" />
          New import
        </Link>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">File</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Rows</th>
                <th className="px-4 py-3 text-right font-medium">Created</th>
                <th className="px-4 py-3 text-right font-medium">Duplicate</th>
                <th className="px-4 py-3 text-right font-medium">Invalid</th>
                <th className="px-4 py-3 text-right font-medium">Suppressed</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batches.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-3">
                    <Link href={`/import/${b.id}`} className="font-medium text-slate-900 hover:text-indigo-700">{b.filename}</Link>
                    <p className="text-xs text-slate-500">
                      {format(b.createdAt, 'd MMM yyyy, HH:mm')}
                      {b.createdBy && ` · ${b.createdBy.name}`}
                      {b.list && ` · → ${b.list.name}`}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[b.status]}`}>{b.status.charAt(0) + b.status.slice(1).toLowerCase()}</span>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-700">{b.totalRows.toLocaleString()}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-700">{b.createdCount.toLocaleString()}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-700">{(b.duplicateInFile + b.alreadyExisting).toLocaleString()}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-700">{b.invalidCount.toLocaleString()}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-700">{b.suppressedCount.toLocaleString()}</td>
                  <td className="px-4 py-3 text-right">
                    {(b.status === 'COMPLETED' || b.status === 'FAILED') && <UndoImportButton id={b.id} filename={b.filename} compact />}
                    {b.status === 'UPLOADED' && <Link href={`/import/${b.id}`} className="btn-secondary px-3 py-1.5 text-xs">Continue</Link>}
                  </td>
                </tr>
              ))}
              {batches.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">No imports yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

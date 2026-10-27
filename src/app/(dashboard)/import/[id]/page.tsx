import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { can, getSessionUser } from '@/lib/rbac'
import { format } from 'date-fns'
import { ArrowLeft } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { rememberedMapping, suggestMapping } from '@/lib/contacts/mapping'
import { ImportCounts } from '@/components/import/ImportCounts'
import { ImportWizard } from '@/components/import/ImportWizard'
import { UndoImportButton } from '@/components/import/UndoImportButton'
import { IMPORT_TARGET_LABELS, type ImportMapping } from '@/lib/validation/import'

export const instant = false

export const metadata: Metadata = { title: 'Import — InviteFlow' }

export default async function ImportBatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // The proxy only knows the JWT; this checks the live role (same pattern as /users).
  const me = await getSessionUser()
  if (!me || !can(me.role, 'contacts.write')) redirect('/forbidden')
  const batch = await prisma.importBatch.findUnique({
    where: { id },
    include: { createdBy: { select: { name: true } }, list: { select: { id: true, name: true } } },
  })
  if (!batch) notFound()

  const headers = batch.headers as string[]

  if (batch.status === 'UPLOADED') {
    const [remembered, lists] = await Promise.all([
      rememberedMapping(batch.headerSignature),
      prisma.contactList.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ])
    return (
      <div className="mx-auto max-w-6xl space-y-5">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Import {batch.filename}</h1>
          <p className="mt-1 text-sm text-slate-600">{headers.length} columns detected. Nothing has been imported yet.</p>
        </div>
        <ImportWizard
          batchId={batch.id}
          filename={batch.filename}
          headers={headers}
          sampleRows={batch.sampleRows as string[][]}
          initialMapping={suggestMapping(headers, remembered)}
          mappingRemembered={Boolean(remembered)}
          lists={lists}
        />
      </div>
    )
  }

  const mapping = (batch.mapping ?? {}) as ImportMapping
  const undoable = batch.status === 'COMPLETED' || batch.status === 'FAILED'

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href="/import" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" />
        All imports
      </Link>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{batch.filename}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {batch.status.charAt(0) + batch.status.slice(1).toLowerCase()} · uploaded {format(batch.createdAt, 'd MMM yyyy, HH:mm')}
            {batch.createdBy && ` by ${batch.createdBy.name}`}
            {batch.durationMs != null && ` · ${(batch.durationMs / 1000).toFixed(1)}s`}
            {batch.list && (
              <>
                {' '}· list <Link href={`/lists/${batch.list.id}`} className="text-indigo-600 hover:underline">{batch.list.name}</Link>
              </>
            )}
            {batch.undoneAt && ` · undone ${format(batch.undoneAt, 'd MMM yyyy, HH:mm')}`}
          </p>
        </div>
        {undoable && <UndoImportButton id={batch.id} filename={batch.filename} />}
      </div>

      {batch.error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">Stopped with an error: {batch.error}. Whatever it created can be removed with Undo.</p>}

      <ImportCounts
        counts={{ new: batch.createdCount, duplicate_in_file: batch.duplicateInFile, existing: batch.alreadyExisting, invalid: batch.invalidCount, suppressed: batch.suppressedCount }}
        total={batch.totalRows}
        newWithoutEmail={batch.createdWithoutEmail}
      />
      {batch.status === 'UNDONE' && <p className="text-sm text-slate-500">The counts above are what the import did before it was undone.</p>}

      <section className="card p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Column mapping used</h2>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {headers.map((h) => (
            <div key={h} className="flex justify-between gap-3">
              <dt className="font-mono text-xs text-slate-600">{h}</dt>
              <dd className="text-slate-900">{mapping[h] ? IMPORT_TARGET_LABELS[mapping[h]] : '—'}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  )
}

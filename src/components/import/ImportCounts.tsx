import { ROW_KIND_LABELS, type RowKind } from '@/lib/validation/import'

const TONE: Record<RowKind, string> = {
  new: 'text-green-700',
  duplicate_in_file: 'text-slate-700',
  existing: 'text-slate-700',
  invalid: 'text-red-700',
  suppressed: 'text-amber-700',
}

const ORDER: RowKind[] = ['new', 'duplicate_in_file', 'existing', 'invalid', 'suppressed']

/** The five buckets every row falls into. They sum to the number of rows. */
export function ImportCounts({ counts, total, newWithoutEmail }: { counts: Record<RowKind, number>; total: number; newWithoutEmail: number }) {
  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {ORDER.map((k) => (
          <div key={k} className="rounded-lg border border-slate-200 bg-white p-3">
            <p className="text-xs font-medium text-slate-500">{ROW_KIND_LABELS[k]}</p>
            <p className={`mt-1 text-xl font-semibold tabular-nums ${TONE[k]}`}>{counts[k].toLocaleString()}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {total.toLocaleString()} data rows in the file.
        {newWithoutEmail > 0 && (
          <>
            {' '}
            <strong className="text-slate-700">{newWithoutEmail.toLocaleString()}</strong> of the new contacts {newWithoutEmail === 1 ? 'has' : 'have'} no email address — kept as contacts without one (phone / website outreach), not dropped.
          </>
        )}
      </p>
    </div>
  )
}

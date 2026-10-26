import Link from 'next/link'

/** Prev/next links that keep every other query param. Server component. */
export function Pagination({
  basePath,
  params,
  page,
  pageCount,
  total,
  pageSize,
}: {
  basePath: string
  params: Record<string, string | undefined>
  page: number
  pageCount: number
  total: number
  pageSize: number
}) {
  const href = (p: number) => {
    const sp = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v)
    if (p > 1) sp.set('page', String(p))
    const qs = sp.toString()
    return qs ? `${basePath}?${qs}` : basePath
  }

  const from = total === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(page * pageSize, total)
  const link = 'btn-secondary px-3 py-1.5 text-xs'
  const disabled = 'btn-secondary pointer-events-none px-3 py-1.5 text-xs opacity-50'

  return (
    <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
      <span>
        {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-2">
        <span className="text-xs text-slate-500">
          Page {page} of {pageCount}
        </span>
        {page > 1 ? (
          <Link href={href(page - 1)} className={link}>
            Previous
          </Link>
        ) : (
          <span className={disabled}>Previous</span>
        )}
        {page < pageCount ? (
          <Link href={href(page + 1)} className={link}>
            Next
          </Link>
        ) : (
          <span className={disabled}>Next</span>
        )}
      </div>
    </div>
  )
}

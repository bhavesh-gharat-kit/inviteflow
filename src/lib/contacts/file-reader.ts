// lib/contacts/file-reader.ts — stream rows out of an uploaded CSV / XLSX.
//
// Everything is an async generator over a stream, so a 20k-row file is held one
// row at a time rather than parsed into one big array. Both formats yield
// `string[]` per row; the first row is the header.

import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream'
import { Readable } from 'node:stream'
import { parse } from 'csv-parse'
import ExcelJS from 'exceljs'
import { UserError } from '@/lib/users'

export type ImportFormat = 'csv' | 'xlsx'

export function detectFormat(filename: string): ImportFormat | null {
  const ext = path.extname(filename).toLowerCase()
  if (ext === '.csv') return 'csv'
  if (ext === '.xlsx') return 'xlsx'
  return null
}

/** Open the stored upload as a stream, whichever provider holds it. */
export async function openStoredFile(file: { storageUrl: string; storagePath: string }): Promise<Readable> {
  if (/^https?:\/\//i.test(file.storageUrl)) {
    const res = await fetch(file.storageUrl)
    if (!res.ok || !res.body) throw new UserError(400, `The stored import file could not be read (${res.status}).`)
    return Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
  }
  // Local provider: the url is /uploads/…, served from public/. Refuse anything
  // that resolves outside it.
  const root = path.join(process.cwd(), 'public', 'uploads')
  const abs = path.resolve(process.cwd(), 'public', '.' + file.storageUrl)
  if (!abs.startsWith(root + path.sep)) throw new UserError(400, 'Invalid stored file path.')
  if (!fs.existsSync(abs)) throw new UserError(404, 'The uploaded file is no longer on disk — upload it again.')
  return fs.createReadStream(abs)
}

/** `;` and tab exports are common from Excel in some locales. */
function sniffDelimiter(head: string): string {
  const firstLine = head.split(/\r?\n/, 1)[0] ?? ''
  const count = (ch: string) => firstLine.split(ch).length - 1
  const best = [',', ';', '\t', '|'].map((d) => [d, count(d)] as const).sort((a, b) => b[1] - a[1])[0]
  return best[1] > 0 ? best[0] : ','
}

async function* csvRows(input: Readable): AsyncGenerator<string[]> {
  const it = input[Symbol.asyncIterator]()
  const first = await it.next()
  if (first.done) return

  const delimiter = sniffDelimiter(Buffer.from(first.value).toString('utf8', 0, 4096))
  const parser = parse({
    delimiter,
    bom: true,
    relax_column_count: true,
    relax_quotes: true,
    skip_empty_lines: true,
  })
  const source = Readable.from(
    (async function* () {
      yield first.value
      for (;;) {
        const next = await it.next()
        if (next.done) return
        yield next.value
      }
    })()
  )
  pipeline(source, parser, () => {}) // errors surface through the parser's iterator

  try {
    for await (const record of parser) yield (record as string[]).map((v) => v ?? '')
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unreadable file'
    throw new UserError(400, `Could not parse the CSV: ${msg}`)
  } finally {
    parser.destroy()
    source.destroy()
    input.destroy()
  }
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if ('richText' in value) return value.richText.map((r) => r.text).join('')
  if ('text' in value) return String(value.text) // hyperlink
  if ('result' in value) return value.result == null ? '' : cellText(value.result as ExcelJS.CellValue)
  if ('error' in value) return ''
  return ''
}

async function* xlsxRows(input: Readable): AsyncGenerator<string[]> {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(input, {
    sharedStrings: 'cache',
    hyperlinks: 'ignore',
    styles: 'cache', // needed to know a numeric cell is really a date
    worksheets: 'emit',
    entries: 'emit',
  })
  try {
    for await (const sheet of reader) {
      // First worksheet only. Anything else would silently merge unrelated tables.
      for await (const row of sheet) {
        const values = row.values as ExcelJS.CellValue[] // 1-indexed, sparse
        const out: string[] = []
        for (let i = 1; i < values.length; i++) out.push(cellText(values[i]))
        if (out.some((v) => v.trim() !== '')) yield out
      }
      return
    }
  } catch (err) {
    if (err instanceof UserError) throw err
    const msg = err instanceof Error ? err.message : 'unreadable file'
    throw new UserError(400, `Could not read the XLSX file: ${msg}`)
  } finally {
    input.destroy()
  }
}

export function readRows(input: Readable, format: ImportFormat): AsyncGenerator<string[]> {
  return format === 'csv' ? csvRows(input) : xlsxRows(input)
}

/** Header cells -> unique, non-empty names. Blank headers become "Column N". */
export function normaliseHeaders(row: string[]): string[] {
  const seen = new Map<string, number>()
  return row.map((cell, i) => {
    const base = cell.replace(/\s+/g, ' ').trim() || `Column ${i + 1}`
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1
    seen.set(base.toLowerCase(), n)
    return n === 1 ? base : `${base} (${n})`
  })
}

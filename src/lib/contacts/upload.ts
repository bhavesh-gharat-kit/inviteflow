// lib/contacts/upload.ts — step 1 of the wizard: store the file, read its headers.

import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import { deleteFile, uploadDocument } from '@/utils/upload'
import { detectFormat, normaliseHeaders, openStoredFile, readRows } from '@/lib/contacts/file-reader'
import { headerSignature, rememberedMapping, suggestMapping } from '@/lib/contacts/mapping'

const SAMPLE_ROWS = 5
const MIME = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const

export async function createImportFromUpload(actorId: string, file: File, req: Request) {
  const format = detectFormat(file.name)
  if (!format) throw new UserError(400, 'Only .csv and .xlsx files can be imported. Save older .xls files as .xlsx first.')
  if (file.size === 0) throw new UserError(400, 'That file is empty.')

  const buffer = Buffer.from(await file.arrayBuffer())
  // An .xlsx is a zip; catching a renamed file here beats a parser stack trace.
  if (format === 'xlsx' && buffer.subarray(0, 2).toString('latin1') !== 'PK') {
    throw new UserError(400, 'That file is not a valid .xlsx workbook.')
  }

  // The browser's MIME type is unreliable for CSV (Excel on Windows says
  // application/vnd.ms-excel, some systems say octet-stream), so it is derived
  // from the extension that was just validated.
  let stored
  try {
    stored = await uploadDocument({ originalFilename: file.name, mimetype: MIME[format], size: buffer.length, buffer }, 'import')
  } catch (err) {
    throw new UserError(400, err instanceof Error ? err.message : 'Upload failed')
  }

  try {
    let headers: string[] | null = null
    const sample: string[][] = []
    const rows = readRows(await openStoredFile({ storageUrl: stored.url, storagePath: stored.absolutePath }), format)
    for await (const row of rows) {
      if (!headers) headers = normaliseHeaders(row)
      else sample.push(headers.map((_, i) => (row[i] ?? '').slice(0, 200)))
      if (sample.length >= SAMPLE_ROWS) break
    }
    await rows.return(undefined) // releases the stream
    if (!headers) throw new UserError(400, 'The file has no rows.')

    const signature = headerSignature(headers)
    const remembered = await rememberedMapping(signature)

    const batch = await prisma.importBatch.create({
      data: {
        filename: file.name.slice(0, 255),
        format,
        storageUrl: stored.url,
        storagePath: stored.absolutePath,
        headers,
        sampleRows: sample,
        headerSignature: signature,
        createdById: actorId,
      },
    })
    await writeAudit({ action: 'import.upload', userId: actorId, entity: 'ImportBatch', entityId: batch.id, meta: { filename: file.name, size: buffer.length }, req })

    return { id: batch.id, headers, sampleRows: sample, mapping: suggestMapping(headers, remembered), mappingRemembered: Boolean(remembered) }
  } catch (err) {
    // Don't leave an unusable file behind.
    await deleteFile(stored.url).catch(() => {})
    throw err
  }
}

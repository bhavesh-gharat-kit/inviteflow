// lib/events/export.ts — the responses dashboard, as an .xlsx workbook.
//
// ExcelJS's *streaming* writer, not the in-memory workbook: a 20,000-invitation
// event would otherwise build the whole document in RAM before a byte reaches
// the client. Rows are pulled from a keyset-paged cursor (streamResponses), so
// neither end of the pipe ever holds more than one page.
//
// XLSX rather than CSV because the answers are arbitrary user text: a cell
// containing a comma, a newline or a leading "=" is a quoting problem in CSV
// and simply a string here. (The CSV exporter in lib/contacts/export.ts has to
// neutralise formulas by hand; a string cell written through ExcelJS is never
// evaluated.)

import ExcelJS from 'exceljs'
import { PassThrough, Readable } from 'node:stream'
import { getEventOrThrow, schemaOf, streamResponses } from '@/lib/events/service'
import { INVITATION_STATUS_LABELS, type InvitationStatusValue, type ResponseQuery } from '@/lib/validation/events'
import { answerColumns } from '@/lib/events/form-schema'

const IST = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })

/** A filename the browser and the filesystem will both accept. */
export function exportFilename(eventName: string): string {
  const base = eventName
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 50)
  return `${base || 'event'}-responses-${new Date().toISOString().slice(0, 10)}.xlsx`
}

export async function responsesWorkbook(eventId: string, query: ResponseQuery): Promise<{
  stream: ReadableStream<Uint8Array>
  filename: string
}> {
  const event = await getEventOrThrow(eventId)
  const schema = schemaOf(event)
  const fields = answerColumns(schema)
  const known = new Set(fields.map((f) => f.key))

  const out = new PassThrough()
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true })
  workbook.creator = 'InviteFlow'
  workbook.created = new Date()

  const sheet = workbook.addWorksheet('Responses', { views: [{ state: 'frozen', ySplit: 1 }] })

  // Two columns are not fields:
  //   a `file` field has no value in `answers` (the upload is a row in
  //   `attachments`), so its own column carries the filename;
  //   "Other answers" catches keys that are in a stored response but no longer
  //   in the schema, so removing a field from the builder never destroys the
  //   answers already collected — the claim the edit screen makes.
  sheet.columns = [
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Organisation', key: 'organisation', width: 34 },
    { header: 'Contact', key: 'contactName', width: 22 },
    { header: 'Email', key: 'email', width: 30 },
    { header: 'City', key: 'city', width: 16 },
    ...fields.map((f) => ({
      header: f.label,
      key: `f_${f.key}`,
      width: f.type === 'textarea' ? 48 : f.type === 'number' ? 14 : 24,
    })),
    { header: 'Other answers', key: 'extra', width: 40 },
    { header: 'Responded at', key: 'respondedAt', width: 22 },
  ]
  sheet.getRow(1).font = { bold: true }
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } }

  // Written in the background: the response streams while rows are produced,
  // so a slow client applies back-pressure rather than filling memory.
  void (async () => {
    try {
      for await (const row of streamResponses(eventId, query)) {
        const files = row.attachments.map((a) => a.name).join(', ') || null
        const cells: Record<string, string | number | null> = {
          status: INVITATION_STATUS_LABELS[row.status as InvitationStatusValue] ?? row.status,
          organisation: row.organisation,
          contactName: row.contactName,
          email: row.email,
          city: row.city,
          respondedAt: row.respondedAt ? IST.format(row.respondedAt) : null,
        }
        for (const f of fields) {
          if (f.type === 'file') {
            cells[`f_${f.key}`] = files
            continue
          }
          const value = row.answers[f.key]
          cells[`f_${f.key}`] =
            value === null || value === undefined ? null : typeof value === 'number' ? value : String(value)
        }
        // Anything the response holds that the schema no longer declares.
        const stale = Object.entries(row.answers)
          .filter(([k]) => !known.has(k))
          .map(([k, v]) => `${k}: ${v === null || v === undefined ? '' : String(v)}`)
        // A file with no file field left in the schema would otherwise vanish.
        if (files && !fields.some((f) => f.type === 'file')) stale.push(`file: ${files}`)
        cells.extra = stale.join('\n') || null

        sheet.addRow(cells).commit()
      }
      sheet.commit()
      await workbook.commit()
    } catch (err) {
      console.error('[events] export failed mid-stream:', err)
      out.destroy(err instanceof Error ? err : new Error(String(err)))
    }
  })()

  return {
    // Readable.toWeb, not PassThrough.toWeb: the latter is the Duplex helper
    // and hands back a { readable, writable } pair, not a stream.
    stream: Readable.toWeb(out) as ReadableStream<Uint8Array>,
    filename: exportFilename(event.name),
  }
}

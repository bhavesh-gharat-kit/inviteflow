// lib/reports/export.ts — the reports screen as a file.
//
// Two formats, because they answer different needs:
//
//   XLSX  one workbook, one sheet per section, with a cover sheet carrying the
//         date range, the timezone and the caveats. This is the one to send
//         someone: a spreadsheet that arrives without the "opens are
//         approximate" note attached will have its open rate quoted as fact.
//   CSV   one section, flat, for piping into something else.
//
// Everything here is computed by lib/reports/service.ts. This file only shapes
// it — so a number in the export can never disagree with the number on screen.
//
// Unlike lib/events/export.ts this builds the workbook in memory rather than
// streaming it: a report is bounded by its own aggregation (fifty campaigns,
// 365 days, 24 hours), not by the size of the contact list, so the streaming
// writer's complexity would buy nothing.

import ExcelJS from 'exceljs'
import { csvCell } from '@/lib/contacts/export'
import { buildReport, type ReportData } from '@/lib/reports/service'
import { REPORT_EXPORT_LABELS, type ReportExportSection } from '@/lib/validation/reports'

const pct = (part: number, whole: number): number | null => (whole > 0 ? Number(((part / whole) * 100).toFixed(2)) : null)

/** The caveats that have to travel with the numbers. */
const CAVEATS = [
  'Opens are approximate and should not be quoted as a count of readers. Apple Mail Privacy Protection loads the tracking pixel for every message on delivery, so those recipients count as opens whether or not anyone looked; clients that block images never load it, so real readers go uncounted.',
  'Clicks are the dependable engagement signal, though some security scanners follow links, which adds clicks no person made.',
  '"Delivered" is sent minus bounced. SMTP gives no delivery receipts, so a message with no bounce report is assumed delivered — which is not the same as knowing it was.',
  'Bounce figures only cover what the IMAP poller has read so far. A bounce can arrive days after the send, so recent campaigns under-report.',
  'Bounce counts come in two kinds and are labelled as such. "Messages" counts each failed message once; "reports" counts the notifications received, and one address retried four times produces four reports for one message. Delivery rates are built from messages.',
  'Bounces marked as needing review were matched to a send by address alone. They are recorded but were deliberately not allowed to suppress anything, because a forged report can also match by address.',
  'Test-mode sends are excluded from every figure: that mail went to the test addresses, not to the contacts.',
  'Send-time figures describe when this system sent, not when recipients prefer to read. The throttle, the per-domain cap and the quiet-hours window shape that distribution far more than recipient behaviour does.',
]

// ---------------------------------------------------------------------------
// Table definitions — shared by both formats
// ---------------------------------------------------------------------------

interface Table {
  name: string
  columns: { header: string; width: number }[]
  rows: (string | number | null)[][]
}

function campaignTable(data: ReportData): Table {
  return {
    name: REPORT_EXPORT_LABELS.campaigns,
    columns: [
      { header: 'Campaign', width: 40 },
      { header: 'Event', width: 24 },
      { header: 'Status', width: 12 },
      { header: 'Started', width: 18 },
      { header: 'Test mode', width: 10 },
      { header: 'Sent', width: 10 },
      { header: 'Failed', width: 9 },
      { header: 'Hard-bounced messages', width: 20 },
      { header: 'Soft-bounced messages', width: 20 },
      { header: 'Bounce reports received', width: 22 },
      { header: 'Delivered', width: 11 },
      { header: 'Delivered %', width: 12 },
      { header: 'Opened (approx)', width: 15 },
      { header: 'Open % (approx)', width: 15 },
      { header: 'Clickers', width: 10 },
      { header: 'Click %', width: 10 },
      { header: 'Unsubscribed', width: 13 },
      { header: 'Unsub %', width: 10 },
    ],
    rows: data.campaigns.map((c) => {
      const delivered = Math.max(0, c.sent - c.hardBounces - c.softBounces)
      return [
        c.name,
        c.eventName,
        c.status,
        c.startedAt ? c.startedAt.toISOString() : null,
        c.wasTestMode ? 'yes' : 'no',
        c.sent,
        c.failed,
        c.hardBounces,
        c.softBounces,
        c.bounceReports,
        delivered,
        pct(delivered, c.sent),
        c.opened,
        pct(c.opened, c.sent),
        c.clickers,
        pct(c.clickers, c.sent),
        c.unsubscribed,
        pct(c.unsubscribed, c.sent),
      ]
    }),
  }
}

function dailyTable(data: ReportData): Table {
  return {
    name: REPORT_EXPORT_LABELS.daily,
    columns: [
      { header: `Day (${data.range.timezone})`, width: 16 },
      { header: 'Sent', width: 10 },
      { header: 'Bounced', width: 10 },
      { header: 'Opened (approx)', width: 15 },
      { header: 'Clicked', width: 10 },
      { header: 'Unsubscribed', width: 13 },
    ],
    rows: data.overTime.map((p) => [p.day, p.sent, p.bounced, p.opened, p.clicked, p.unsubscribed]),
  }
}

function bounceTable(data: ReportData): Table {
  return {
    name: REPORT_EXPORT_LABELS.bounces,
    columns: [
      { header: 'Type', width: 10 },
      { header: 'Status code', width: 12 },
      { header: 'Count', width: 9 },
      { header: 'Example diagnostic', width: 90 },
    ],
    rows: data.bounces.byReason.map((r) => [r.type, r.statusCode, r.count, r.example]),
  }
}

function eventTable(data: ReportData): Table {
  return {
    name: REPORT_EXPORT_LABELS.events,
    columns: [
      { header: 'Event', width: 36 },
      { header: 'Starts', width: 18 },
      { header: 'Capacity', width: 10 },
      { header: 'Invited', width: 10 },
      { header: 'Accepted', width: 10 },
      { header: 'Declined', width: 10 },
      { header: 'Waitlisted', width: 11 },
      { header: 'Opened page, no answer', width: 20 },
      { header: 'No response', width: 12 },
      { header: 'Response %', width: 12 },
      { header: 'Accept %', width: 10 },
    ],
    rows: data.events.map((e) => {
      const responded = e.accepted + e.declined + e.waitlisted
      return [
        e.name,
        e.startsAt.toISOString(),
        e.capacity,
        e.invited,
        e.accepted,
        e.declined,
        e.waitlisted,
        e.viewed,
        e.noResponse,
        pct(responded, e.invited),
        pct(e.accepted, e.invited),
      ]
    }),
  }
}

function sendTimeTable(data: ReportData): Table {
  const rows: (string | number | null)[][] = data.sendTimes.byHour.map((h) => [
    'hour of day',
    String(h.hour).padStart(2, '0') + ':00',
    h.sent,
    h.opened,
    h.clicked,
    h.sent >= data.sendTimes.minimumSample ? pct(h.clicked, h.sent) : null,
  ])
  const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
  for (const d of data.sendTimes.byWeekday) {
    rows.push([
      'day of week',
      weekdays[d.weekday],
      d.sent,
      d.opened,
      d.clicked,
      d.sent >= data.sendTimes.minimumSample ? pct(d.clicked, d.sent) : null,
    ])
  }
  return {
    name: REPORT_EXPORT_LABELS.sendtimes,
    columns: [
      { header: 'Grouping', width: 14 },
      { header: 'Slot', width: 12 },
      { header: 'Sent', width: 10 },
      { header: 'Opened (approx)', width: 15 },
      { header: 'Clicked', width: 10 },
      { header: `Click % (blank below ${data.sendTimes.minimumSample} sends)`, width: 34 },
    ],
    rows,
  }
}

function tableFor(section: ReportExportSection, data: ReportData): Table {
  switch (section) {
    case 'campaigns':
      return campaignTable(data)
    case 'daily':
      return dailyTable(data)
    case 'bounces':
      return bounceTable(data)
    case 'events':
      return eventTable(data)
    case 'sendtimes':
      return sendTimeTable(data)
  }
}

export function exportFilename(days: number, extension: 'csv' | 'xlsx', section?: ReportExportSection): string {
  const day = new Date().toISOString().slice(0, 10)
  const part = extension === 'csv' && section ? `-${section}` : ''
  return `inviteflow-report${part}-${days}d-${day}.${extension}`
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** One section, flat. The caveats ride along as comment lines above the header. */
export async function reportCsv(days: number, section: ReportExportSection): Promise<{ body: string; filename: string }> {
  const data = await buildReport(days)
  const table = tableFor(section, data)
  const lines: string[] = [
    `# InviteFlow — ${table.name}`,
    `# ${data.range.from.toISOString().slice(0, 10)} to ${data.range.to.toISOString().slice(0, 10)} (${data.range.days} days, ${data.range.timezone})`,
    ...CAVEATS.map((c) => `# ${c}`),
    '',
  ]
  lines.push(table.columns.map((c) => csvCell(c.header)).join(','))
  for (const row of table.rows) {
    lines.push(row.map((cell) => csvCell(cell === null || cell === undefined ? '' : String(cell))).join(','))
  }
  // BOM so Excel reads it as UTF-8 rather than guessing a code page.
  return { body: '﻿' + lines.join('\r\n') + '\r\n', filename: exportFilename(days, 'csv', section) }
}

// ---------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------

export async function reportWorkbook(days: number): Promise<{ body: Buffer; filename: string }> {
  const data = await buildReport(days)
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'InviteFlow'
  workbook.created = new Date()

  // ─── cover ────────────────────────────────────────────────────────────────
  // First sheet, so the caveats are what someone sees before the numbers.
  const cover = workbook.addWorksheet('About this report')
  cover.columns = [{ width: 24 }, { width: 110 }]
  const cell = (label: string, value: string) => cover.addRow([label, value])
  cover.addRow(['InviteFlow report']).font = { bold: true, size: 14 }
  cover.addRow([])
  cell('Generated', new Date().toISOString())
  cell('Period', `${data.range.from.toISOString().slice(0, 10)} to ${data.range.to.toISOString().slice(0, 10)} (${data.range.days} days)`)
  cell('Timezone', data.range.timezone)
  cell('Campaigns started', String(data.totals.campaigns))
  cell('Messages sent', String(data.totals.sent))
  cell('Hard bounces', String(data.totals.hardBounces))
  cell('Soft bounces', String(data.totals.softBounces))
  cell('Unsubscribes', String(data.totals.unsubscribed))
  cell('Test sends excluded', String(data.totals.excludedTestSends))
  cover.addRow([])
  cover.addRow(['Read this before quoting any number below']).font = { bold: true }
  for (const caveat of CAVEATS) {
    const row = cover.addRow(['', caveat])
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' }
    row.height = 28
  }

  // ─── one sheet per section ────────────────────────────────────────────────
  for (const section of ['campaigns', 'daily', 'bounces', 'events', 'sendtimes'] as const) {
    const table = tableFor(section, data)
    // Sheet names cannot exceed 31 characters or contain : \ / ? * [ ]
    const sheet = workbook.addWorksheet(table.name.slice(0, 31).replace(/[:\\/?*[\]]/g, '-'), {
      views: [{ state: 'frozen', ySplit: 1 }],
    })
    sheet.columns = table.columns.map((c) => ({ header: c.header, width: c.width }))
    const header = sheet.getRow(1)
    header.font = { bold: true }
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } }
    for (const row of table.rows) sheet.addRow(row)
    if (table.rows.length === 0) sheet.addRow(['(nothing in this period)'])
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: table.columns.length } }
  }

  // ExcelJS types this as Promise<ExcelJS.Buffer>, which is an ArrayBuffer-like.
  const body = Buffer.from(await workbook.xlsx.writeBuffer())
  return { body, filename: exportFilename(days, 'xlsx') }
}

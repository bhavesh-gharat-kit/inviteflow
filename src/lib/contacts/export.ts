// lib/contacts/export.ts — stream contacts out as CSV.
//
// Keyset-paged (WHERE id > last), so a 100k-row export never holds more than one
// page in memory and never gets slower as it goes.

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { buildContactWhere } from '@/lib/contacts/query'
import type { ContactFilter } from '@/lib/validation/contacts'

const PAGE = 2000
const BASE_COLUMNS = ['email', 'name', 'organisation', 'phone', 'city', 'state', 'type', 'website', 'source', 'status', 'suppressed', 'created_at'] as const

/**
 * One CSV cell. Quoted when needed. Cells that a spreadsheet would run as a
 * formula (leading = or @, tab, CR) get a leading apostrophe; a leading + or -
 * is left alone when the cell is just a phone-style number, so "+91 98…" stays
 * a phone number.
 */
export function csvCell(value: string | null | undefined): string {
  let v = value ?? ''
  if (/^[=@\t\r]/.test(v) || (/^[+-]/.test(v) && !/^[+-]?[\d\s().-]+$/.test(v))) v = `'${v}`
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

const row = (cells: (string | null | undefined)[]) => cells.map(csvCell).join(',') + '\r\n'

export async function customFieldKeys(filter: ContactFilter): Promise<string[]> {
  const where = buildContactWhere(filter)
  const keys = new Set<string>()
  let cursor: string | undefined
  for (;;) {
    const page = await prisma.contact.findMany({
      where: { AND: [where, { customFields: { not: Prisma.DbNull } }] },
      select: { id: true, customFields: true },
      orderBy: { id: 'asc' },
      take: 5000,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    })
    if (!page.length) break
    for (const c of page) {
      if (c.customFields && typeof c.customFields === 'object' && !Array.isArray(c.customFields)) {
        Object.keys(c.customFields).forEach((k) => keys.add(k))
      }
    }
    cursor = page[page.length - 1].id
  }
  return [...keys].sort((a, b) => a.localeCompare(b))
}

/** A ReadableStream of CSV bytes for the contacts matching `filter`. */
export async function contactsCsvStream(filter: ContactFilter): Promise<{ stream: ReadableStream<Uint8Array> }> {
  const where = buildContactWhere(filter)
  const customKeys = await customFieldKeys(filter)
  const enc = new TextEncoder()
  let cursor: string | undefined
  let headerSent = false

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!headerSent) {
          headerSent = true
          // BOM so Excel opens the file as UTF-8 rather than guessing a code page.
          controller.enqueue(enc.encode('﻿' + row([...BASE_COLUMNS, ...customKeys])))
          return
        }
        const page = await prisma.contact.findMany({
          where,
          orderBy: { id: 'asc' },
          take: PAGE,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        })
        if (!page.length) {
          controller.close()
          return
        }
        cursor = page[page.length - 1].id

        const emails = page.flatMap((c) => (c.email ? [c.email] : []))
        const suppressed = emails.length
          ? new Set((await prisma.suppression.findMany({ where: { email: { in: emails } }, select: { email: true } })).map((s) => s.email))
          : new Set<string>()

        let out = ''
        for (const c of page) {
          const custom = (c.customFields && typeof c.customFields === 'object' && !Array.isArray(c.customFields) ? c.customFields : {}) as Record<string, unknown>
          out += row([
            c.email,
            c.name,
            c.organisation,
            c.phone,
            c.city,
            c.state,
            c.type,
            c.website,
            c.source,
            c.status,
            c.email && suppressed.has(c.email) ? 'yes' : 'no',
            c.createdAt.toISOString(),
            ...customKeys.map((k) => (custom[k] == null ? '' : String(custom[k]))),
          ])
        }
        controller.enqueue(enc.encode(out))
      } catch (err) {
        controller.error(err)
      }
    },
  })
  return { stream }
}

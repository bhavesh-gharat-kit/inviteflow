// lib/contacts/mapping.ts — suggesting and remembering column mappings.

import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import type { ImportMapping, ImportTarget } from '@/lib/validation/import'

const key = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '')

const SYNONYMS: Record<string, ImportTarget> = {}
const add = (target: ImportTarget, ...names: string[]) => names.forEach((n) => (SYNONYMS[key(n)] = target))
add('email', 'email', 'e-mail', 'email address', 'emailid', 'mail', 'primary email')
add('organisation', 'organisation', 'organization', 'company', 'company name', 'company_name', 'institute', 'institute name', 'college', 'college name', 'school', 'org', 'business name')
add('name', 'name', 'full name', 'contact name', 'contact person', 'contact', 'person', 'first name')
add('phone', 'phone', 'phone number', 'mobile', 'mobile number', 'telephone', 'tel', 'contact number', 'whatsapp')
add('city', 'city', 'town')
add('state', 'state', 'province', 'region')
add('type', 'type', 'category', 'segment')
add('website', 'website', 'web', 'url', 'site', 'web site', 'homepage')
add('source', 'source', 'lead source')

/** Best guess for one header; anything unrecognised is kept as a custom field. */
export function suggestTarget(header: string): ImportTarget {
  return SYNONYMS[key(header)] ?? 'custom'
}

/**
 * Suggest a mapping: a remembered one for this header shape if there is one,
 * otherwise guesses. A standard field is only suggested once, so two similar
 * columns (e.g. "Email" and "Alt Email") never both claim `email`.
 */
export function suggestMapping(headers: string[], remembered?: ImportMapping | null): ImportMapping {
  const out: ImportMapping = {}
  const taken = new Set<ImportTarget>()
  for (const h of headers) {
    let t: ImportTarget = remembered?.[h] ?? suggestTarget(h)
    if (t !== 'custom' && t !== 'skip') {
      if (taken.has(t)) t = 'custom'
      else taken.add(t)
    }
    out[h] = t
  }
  return out
}

/** Order-insensitive hash of the header row: the "shape" of a file. */
export function headerSignature(headers: string[]): string {
  const norm = headers.map(key).filter(Boolean).sort()
  return createHash('sha1').update(norm.join('\u0000')).digest('hex')
}

export async function rememberedMapping(signature: string): Promise<ImportMapping | null> {
  const row = await prisma.importMapping.findUnique({ where: { headerSignature: signature } })
  return row ? (row.mapping as ImportMapping) : null
}

export async function rememberMapping(signature: string, mapping: ImportMapping): Promise<void> {
  await prisma.importMapping.upsert({
    where: { headerSignature: signature },
    create: { headerSignature: signature, mapping },
    update: { mapping },
  })
}

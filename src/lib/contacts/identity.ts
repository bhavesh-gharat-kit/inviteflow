// lib/contacts/identity.ts — how a contact WITHOUT an email is recognised.
//
// Emails dedupe on the address itself. Roughly half of a scraped prospect list
// has none, and without a stable key a re-import would create all of those a
// second time. The key is a hash of the fields that identify the business.

import { createHash } from 'node:crypto'

export interface IdentityInput {
  name?: string | null
  organisation?: string | null
  phone?: string | null
  city?: string | null
  state?: string | null
  website?: string | null
  customFields?: Record<string, string> | null
}

const squash = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Is there anything here worth keeping as a contact when there is no email? */
export function hasIdentity(c: IdentityInput): boolean {
  return Boolean(squash(c.name) || squash(c.organisation) || squash(c.phone) || squash(c.website))
}

/** 40-char hex key, stable across imports. Null when there is nothing to identify the row by. */
export function identityKeyFor(c: IdentityInput): string | null {
  if (!hasIdentity(c)) return null
  // A street address tells two branches of one institute apart, so it counts
  // when the file carries one (it lands in customFields, not a platform field).
  const address = c.customFields
    ? Object.entries(c.customFields).find(([k]) => k.trim().toLowerCase() === 'address')?.[1]
    : undefined
  const parts = [c.name, c.organisation, c.phone, c.city, c.state, c.website, address].map(squash)
  return createHash('sha1').update(JSON.stringify(parts)).digest('hex')
}

// lib/templates/tags.ts — the merge tags a template may use, declared once.
// Shared by the renderer (what is "known") and the editor palette. No imports
// from the server side, so client components can use it.

export interface TagDef {
  /** The path inside {{ }}. */
  path: string
  label: string
  description: string
  /** Offered with a fallback pre-filled in the palette (fields that are often blank). */
  suggestFallback?: string
}

export const CONTACT_TAGS: TagDef[] = [
  { path: 'contact.organisation', label: 'Organisation', description: 'Institute / company name', suggestFallback: 'Team' },
  { path: 'contact.name', label: 'Contact name', description: 'Person, when the list has one', suggestFallback: 'there' },
  { path: 'contact.city', label: 'City', description: '', suggestFallback: 'your city' },
  { path: 'contact.state', label: 'State', description: '' },
  { path: 'contact.type', label: 'Type', description: 'Coaching Center, Tuition Center…' },
  { path: 'contact.email', label: 'Email', description: '' },
  { path: 'contact.phone', label: 'Phone', description: '' },
  { path: 'contact.website', label: 'Website', description: 'Only http(s)/mailto/tel links render' },
]

export const EVENT_TAGS: TagDef[] = [
  { path: 'event.name', label: 'Event name', description: 'Filled in by campaigns (phase 4)' },
  { path: 'event.startsAt', label: 'Event start', description: 'Date and time' },
  { path: 'event.venue', label: 'Event venue', description: '' },
]

export const LINK_TAGS: TagDef[] = [
  { path: 'rsvp_url', label: 'RSVP link', description: 'Per-recipient link (phase 6)' },
  { path: 'unsubscribe_url', label: 'Unsubscribe link', description: 'Per-recipient, one click (phase 5)' },
]

export const ALL_TAGS: TagDef[] = [...CONTACT_TAGS, ...EVENT_TAGS, ...LINK_TAGS]

const KNOWN = new Set(ALL_TAGS.map((t) => t.path))

/** `contact.custom.<key>` reads a custom field imported from a CSV column. */
export const CUSTOM_PREFIX = 'contact.custom.'

export function isKnownPath(path: string): boolean {
  return KNOWN.has(path) || (path.startsWith(CUSTOM_PREFIX) && path.length > CUSTOM_PREFIX.length)
}

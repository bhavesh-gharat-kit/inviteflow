// lib/events/ics.ts — an iCalendar (RFC 5545) attachment for the RSVP confirmation.
//
// Hand-written, like the merge-tag renderer, and for the same reason: the
// format is small, every value that goes into it comes from user-editable data
// (event name, venue, an invitee's organisation), and a library would be a
// dependency carrying more surface than the 80 lines it replaces.
//
// The three rules that decide whether a calendar app accepts the file:
//
//   1. CRLF line endings. Not "\n". Outlook rejects LF-only files outright.
//   2. Lines folded at 75 OCTETS — not characters. A Devanagari event name is
//      3 bytes per character in UTF-8, so counting characters would produce
//      lines that are legal to a JS string and illegal to a parser.
//   3. TEXT values escape backslash, semicolon, comma and newline, in that
//      order. Getting the order wrong double-escapes the backslashes.
//
// Times are written as UTC (`...Z`) rather than with a VTIMEZONE block: a
// floating or zoned time needs the whole timezone definition inlined to be
// unambiguous, while a UTC instant is correct everywhere and is what every
// client converts into the reader's own zone.

export interface IcsEvent {
  /** Stable across re-sends for the same invitation, so an updated invite replaces the old one. */
  uid: string
  title: string
  description?: string | null
  location?: string | null
  startsAt: Date
  endsAt?: Date | null
  /** Bumped on every re-send so a calendar treats the newer file as an update. */
  sequence?: number
  organiser?: { name: string; email: string } | null
  url?: string | null
}

/** RFC 5545 TEXT escaping. Order matters: backslash first. */
function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
}

/** "20261115T093000Z" */
export function icsDate(date: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return (
    `${p(date.getUTCFullYear(), 4)}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}` +
    `T${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`
  )
}

/**
 * Fold one content line to 75 octets, continuation lines beginning with a
 * single space. Measured in UTF-8 bytes, and never splitting a code point —
 * half a Devanagari character is not valid UTF-8 and the line would be dropped.
 */
export function foldLine(line: string): string {
  const bytes = Buffer.from(line, 'utf8')
  if (bytes.length <= 75) return line

  const out: string[] = []
  let start = 0
  // 75 for the first line; 74 afterwards, because the leading space counts.
  let limit = 75

  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length)
    // Walk back off a continuation byte (10xxxxxx) so the cut is on a boundary.
    if (end < bytes.length) while (end > start && (bytes[end] & 0xc0) === 0x80) end--
    out.push(bytes.subarray(start, end).toString('utf8'))
    start = end
    limit = 74
  }
  return out[0] + out.slice(1).map((chunk) => `\r\n ${chunk}`).join('')
}

/** The complete file, as a UTF-8 string. */
export function buildIcs(event: IcsEvent): string {
  // Default to one hour: a VEVENT with no DTEND is read as a zero-length
  // instant by some clients and as all-day by others.
  const end = event.endsAt ?? new Date(event.startsAt.getTime() + 60 * 60_000)

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Kumarinfotech//InviteFlow//EN',
    'CALSCALE:GREGORIAN',
    // PUBLISH, not REQUEST: REQUEST turns the file into a meeting invitation
    // that expects iTIP replies back to the organiser. The RSVP already
    // happened on the web page; this is the "save the date" that follows it.
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${escapeText(event.uid)}`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(event.startsAt)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${escapeText(event.title)}`,
    `SEQUENCE:${Math.max(0, Math.floor(event.sequence ?? 0))}`,
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE',
  ]

  if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`)
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`)
  if (event.url) lines.push(`URL:${escapeText(event.url)}`)
  if (event.organiser?.email) {
    lines.push(`ORGANIZER;CN=${escapeText(event.organiser.name)}:mailto:${escapeText(event.organiser.email)}`)
  }

  // A 24-hour reminder. VALARM is what makes the file useful rather than
  // decorative, and DISPLAY is the one action every client supports.
  lines.push(
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-P1D',
    `DESCRIPTION:${escapeText(`Tomorrow: ${event.title}`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  )

  return lines.map(foldLine).join('\r\n') + '\r\n'
}

/** A filename-safe slug for the .ics attachment. */
export function icsFilename(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60)
  return `${base || 'event'}.ics`
}

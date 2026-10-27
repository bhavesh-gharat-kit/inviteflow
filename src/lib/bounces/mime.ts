// lib/bounces/mime.ts — a minimal MIME walker, used only for bounce reports.
//
// Why hand-written when `mailparser` is already a dependency: mailparser
// *silently drops* the `message/delivery-status` part of a `multipart/report`.
// Verified on a real Postfix DSN before writing this — the parsed result had
// one attachment (`message/rfc822-headers`), the human-readable text, and no
// trace of the delivery-status block anywhere. That block is the entire
// machine-readable content of a bounce: the recipient, the Action and the
// Status code. A bounce parser built on mailparser alone would be guessing from
// prose.
//
// So the structured walk happens here, over the raw bytes IMAP handed us, and
// mailparser is kept for exactly the job it is good at: decoding the top-level
// headers (folded, RFC 2047 encoded-words, odd charsets) in lib/bounces/parse.ts.
//
// Scope is deliberately small. This is not a general MIME implementation: it
// reads the part tree, the headers of each part, and the body with its
// Content-Transfer-Encoding undone. No nested-message recursion beyond what a
// report needs, no RFC 2231 parameter continuations (no mail server in the wild
// splits a `boundary`), no multipart/signed verification.

/** One MIME part. `children` is empty for anything that is not a multipart. */
export interface MimePart {
  /** Lowercased media type, e.g. `text/plain`. Defaults to `text/plain` per RFC 2045. */
  type: string
  /** Lowercased Content-Type parameter names → raw values (quotes stripped). */
  params: Record<string, string>
  /** Lowercased header name → unfolded value. Repeats keep the FIRST occurrence. */
  headers: Map<string, string>
  /** Every value for a repeated header, in order. */
  headerList: [string, string][]
  /** Body with Content-Transfer-Encoding decoded; empty for a multipart. */
  body: Buffer
  children: MimePart[]
}

const MAX_DEPTH = 12
/** A bounce report is small. Anything past this is a mail loop or an attack. */
const MAX_PARTS = 200

// ---------------------------------------------------------------------------
// Headers
// ---------------------------------------------------------------------------

/** Join the continuation lines of a folded header value into one line. */
export function unfold(value: string): string {
  return value.replace(/\r?\n[ \t]+/g, ' ').trim()
}

/**
 * Split a block of header lines. Tolerates bare LF (plenty of mail servers
 * write it), a missing final newline, and a line with no colon (skipped rather
 * than throwing — a malformed bounce still has to be read).
 */
export function parseHeaderLines(block: string): [string, string][] {
  const out: [string, string][] = []
  // Unfold first, so a folded value is one entry regardless of where it broke.
  for (const line of unfoldBlock(block)) {
    const colon = line.indexOf(':')
    if (colon < 1) continue
    out.push([line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()])
  }
  return out
}

function unfoldBlock(block: string): string[] {
  const lines = block.split(/\r?\n/)
  const out: string[] = []
  for (const line of lines) {
    if (/^[ \t]/.test(line) && out.length > 0) out[out.length - 1] += ' ' + line.trim()
    else if (line.trim() !== '') out.push(line)
  }
  return out
}

/**
 * `multipart/report; report-type=delivery-status; boundary="x"` →
 * `{ type: 'multipart/report', params: { 'report-type': …, boundary: 'x' } }`.
 *
 * Walks the string rather than splitting on `;`, because a quoted parameter
 * value is allowed to contain a semicolon — and a boundary often does.
 */
export function parseContentType(raw: string | undefined): { type: string; params: Record<string, string> } {
  if (!raw) return { type: 'text/plain', params: {} }
  const value = unfold(raw)
  const params: Record<string, string> = {}

  let i = value.indexOf(';')
  const type = (i === -1 ? value : value.slice(0, i)).trim().toLowerCase()
  if (i === -1) return { type: type || 'text/plain', params }

  while (i < value.length) {
    i++ // step over the ';'
    while (i < value.length && /[\s;]/.test(value[i])) i++
    const eq = value.indexOf('=', i)
    if (eq === -1) break
    const name = value.slice(i, eq).trim().toLowerCase()
    let j = eq + 1
    while (j < value.length && /\s/.test(value[j])) j++

    let raw2: string
    if (value[j] === '"') {
      j++
      let buf = ''
      while (j < value.length && value[j] !== '"') {
        // A quoted-pair: \" inside a quoted string is a literal quote.
        if (value[j] === '\\' && j + 1 < value.length) j++
        buf += value[j++]
      }
      raw2 = buf
      j++ // the closing quote
    } else {
      const end = value.indexOf(';', j)
      raw2 = value.slice(j, end === -1 ? value.length : end).trim()
      j = end === -1 ? value.length : end
    }
    if (name) params[name] = raw2
    i = value.indexOf(';', j)
    if (i === -1) break
  }

  return { type: type || 'text/plain', params }
}

// ---------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------

function decodeQuotedPrintable(input: Buffer): Buffer {
  const text = input.toString('latin1')
  const out: number[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch !== '=') {
      out.push(text.charCodeAt(i))
      continue
    }
    // A soft line break: "=\r\n" or "=\n" means "this line continues".
    if (text[i + 1] === '\n') {
      i += 1
      continue
    }
    if (text[i + 1] === '\r' && text[i + 2] === '\n') {
      i += 2
      continue
    }
    const hex = text.slice(i + 1, i + 3)
    if (/^[0-9a-fA-F]{2}$/.test(hex)) {
      out.push(Number.parseInt(hex, 16))
      i += 2
    } else {
      // A stray '=' is kept verbatim rather than dropped: the diagnostic text
      // it sits in is what a human will read.
      out.push(0x3d)
    }
  }
  return Buffer.from(out)
}

function decodeBody(body: Buffer, encoding: string | undefined): Buffer {
  switch ((encoding ?? '').trim().toLowerCase()) {
    case 'base64':
      // Buffer's base64 decoder ignores whitespace and stops at bad input,
      // which is the forgiving behaviour we want for a third-party report.
      return Buffer.from(body.toString('latin1'), 'base64')
    case 'quoted-printable':
      return decodeQuotedPrintable(body)
    default:
      return body
  }
}

/**
 * A part's body as a string. utf-8 by default; the legacy single-byte charsets
 * are all read as latin1, which gets the ASCII that matters in an SMTP
 * diagnostic right and never throws. Unknown charset falls back to utf-8 with
 * replacement characters rather than failing the whole parse.
 */
export function partText(part: MimePart): string {
  const charset = (part.params.charset ?? 'utf-8').toLowerCase().replace(/^["']|["']$/g, '')
  if (/^(iso-8859-|windows-125|cp125|latin)/.test(charset)) return part.body.toString('latin1')
  if (charset === 'us-ascii' || charset === 'ascii') return part.body.toString('latin1')
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(part.body)
  } catch {
    return part.body.toString('latin1')
  }
}

// ---------------------------------------------------------------------------
// RFC 2047 encoded-words
// ---------------------------------------------------------------------------

/**
 * `=?utf-8?B?SGVsbG8=?=` → `Hello`. Used for a bounce's own Subject when
 * mailparser is not the one reading it (the quoted original headers).
 * Anything that does not decode is left exactly as it was.
 */
export function decodeWords(value: string): string {
  return value.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (whole, charset: string, enc: string, text: string) => {
    try {
      const bytes =
        enc.toLowerCase() === 'b'
          ? Buffer.from(text, 'base64')
          : // Q encoding is quoted-printable with '_' standing in for a space.
            decodeQuotedPrintable(Buffer.from(text.replace(/_/g, ' '), 'latin1'))
      const cs = charset.toLowerCase()
      if (/^(iso-8859-|windows-125|cp125|latin|us-ascii|ascii)/.test(cs)) return bytes.toString('latin1')
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    } catch {
      return whole
    }
  })
}

// ---------------------------------------------------------------------------
// The walk
// ---------------------------------------------------------------------------

/** Index of the end of the header block, and where the body starts. */
function splitHeaders(raw: Buffer): { header: string; bodyStart: number } {
  // Look for CRLF CRLF first, then LF LF: a server that writes bare LF must
  // still be readable, and checking CRLF first keeps a CR out of the headers.
  const crlf = raw.indexOf('\r\n\r\n')
  const lf = raw.indexOf('\n\n')
  let end: number
  let skip: number
  if (crlf !== -1 && (lf === -1 || crlf <= lf)) {
    end = crlf
    skip = 4
  } else if (lf !== -1) {
    end = lf
    skip = 2
  } else {
    // All headers, no body. A bare `message/rfc822-headers` part looks like this.
    return { header: raw.toString('latin1'), bodyStart: raw.length }
  }
  return { header: raw.subarray(0, end).toString('latin1'), bodyStart: end + skip }
}

/**
 * Split a multipart body on its boundary.
 *
 * The delimiter only counts at the start of a line, which is what keeps a
 * boundary string appearing inside a quoted original message from cutting the
 * part in half.
 */
function splitOnBoundary(body: Buffer, boundary: string): Buffer[] {
  const delimiter = `--${boundary}`
  const text = body.toString('latin1')
  const parts: Buffer[] = []

  let searchFrom = 0
  let openAt = -1
  for (;;) {
    const at = text.indexOf(delimiter, searchFrom)
    if (at === -1) break
    // Must be at the very start of the body or immediately after a newline.
    const atLineStart = at === 0 || text[at - 1] === '\n'
    if (!atLineStart) {
      searchFrom = at + delimiter.length
      continue
    }
    const after = text.slice(at + delimiter.length, at + delimiter.length + 2)
    const isClose = after.startsWith('--')
    // Anything other than a newline (or the closing --) after the boundary
    // means this is a longer, different boundary string.
    if (!isClose && !/^(\r?\n|$)/.test(after)) {
      searchFrom = at + delimiter.length
      continue
    }

    if (openAt !== -1) {
      let end = at
      // Drop the CRLF that belongs to the delimiter, not to the content.
      if (text[end - 1] === '\n') end--
      if (text[end - 1] === '\r') end--
      parts.push(body.subarray(openAt, Math.max(openAt, end)))
    }
    if (isClose) return parts

    let start = at + delimiter.length
    while (start < text.length && text[start] !== '\n') start++ // past any transport padding
    openAt = start + 1
    searchFrom = openAt
  }

  // No closing delimiter — a truncated report. Keep what is there.
  if (openAt !== -1 && openAt < body.length) parts.push(body.subarray(openAt))
  return parts
}

function walk(raw: Buffer, depth: number, budget: { parts: number }): MimePart {
  const { header, bodyStart } = splitHeaders(raw)
  const headerList = parseHeaderLines(header)
  const headers = new Map<string, string>()
  for (const [name, value] of headerList) if (!headers.has(name)) headers.set(name, value)

  const { type, params } = parseContentType(headers.get('content-type'))
  const rawBody = raw.subarray(bodyStart)
  const part: MimePart = { type, params, headers, headerList, body: Buffer.alloc(0), children: [] }

  if (type.startsWith('multipart/') && params.boundary && depth < MAX_DEPTH) {
    for (const chunk of splitOnBoundary(rawBody, params.boundary)) {
      if (budget.parts++ > MAX_PARTS) break
      part.children.push(walk(chunk, depth + 1, budget))
    }
    // A multipart whose boundary never appeared is not really a multipart;
    // keeping the body means the text can still be scraped for a status code.
    if (part.children.length === 0) part.body = rawBody
    return part
  }

  part.body = decodeBody(rawBody, headers.get('content-transfer-encoding'))
  return part
}

/** Parse a whole RFC 822 message into its part tree. Never throws. */
export function parseMime(raw: Buffer): MimePart {
  return walk(raw, 0, { parts: 0 })
}

/** Every part in the tree, parents before children. */
export function flatten(root: MimePart): MimePart[] {
  const out: MimePart[] = []
  const stack: MimePart[] = [root]
  while (stack.length > 0) {
    const part = stack.shift()!
    out.push(part)
    stack.unshift(...part.children)
  }
  return out
}

/** Every part whose media type is exactly `type`. */
export function partsOfType(root: MimePart, type: string): MimePart[] {
  return flatten(root).filter((p) => p.type === type)
}

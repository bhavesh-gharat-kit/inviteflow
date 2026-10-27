// lib/tracking/links.ts — find and rewrite the links in an HTML email body.
//
// Pure functions, no I/O: the dispatcher resolves slugs from the database first
// and then asks for the rewrite, so this file can be tested without a server.
//
// Only `<a href>` is touched. Everything else in the document is copied through
// byte for byte. A link is tracked only when its (entity-decoded) target is an
// absolute http(s) URL; that one rule already excludes mailto:, tel:, #anchors,
// relative paths, javascript: and data:. On top of that:
//
//   • the recipient's own unsubscribe link is never rewritten — wrapping it
//     would put a redirect hop in front of the opt-out;
//   • links already pointing at this app's /u/, /rsvp/ or /api/t/ routes are
//     left alone. /rsvp/ matters for a second reason: that URL is unique PER
//     RECIPIENT, so tracking it would write one TrackedLink row per invitee —
//     turning a per-campaign lookup table into a copy of the invitation list,
//     with every token in it.

export const MAX_TRACKED_URL_LENGTH = 2048

export interface SkipRules {
  /** Absolute public base URL of this app, without a trailing slash. */
  baseUrl: string
  /** This message's unsubscribe URL, exactly as rendered into the body. */
  unsubscribeUrl: string | null
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Decode the entities an HTML attribute value can contain. */
export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return NAMED[body.toLowerCase()] ?? whole
  })
}

function escapeAttr(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/** Absolute http(s) URL we are willing to store and redirect to. Null otherwise. */
export function normaliseTrackableUrl(raw: string): string | null {
  // Browsers drop tabs/newlines inside a URL and ignore surrounding whitespace.
  const url = raw.replace(/[\t\n\r]/g, '').trim()
  if (url.length === 0 || url.length > MAX_TRACKED_URL_LENGTH) return null
  if (!/^https?:\/\//i.test(url)) return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (!parsed.hostname) return null
  } catch {
    return null
  }
  return url
}

function shouldTrack(url: string, rules: SkipRules): boolean {
  if (rules.unsubscribeUrl && url === rules.unsubscribeUrl) return false
  const base = rules.baseUrl.replace(/\/+$/, '')
  if (base && (url.startsWith(`${base}/u/`) || url.startsWith(`${base}/rsvp/`) || url.startsWith(`${base}/api/t/`))) return false
  return true
}

// A start tag, tolerating `>` inside quoted attribute values.
const A_TAG = /<a(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>/gi
// One attribute: name, optionally = and a double-quoted, single-quoted or bare value.
const ATTR = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

interface HrefSpan {
  /** Index of the first character of the value, inside the tag. */
  start: number
  end: number
  value: string
  quote: '"' | "'" | ''
}

function findHref(tag: string): HrefSpan | null {
  // Skip "<a" and walk the attributes in order, so an "href=" that sits inside
  // another attribute's quoted value (title="x href=y") is never mistaken for one.
  const inner = tag.slice(2)
  ATTR.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = ATTR.exec(inner))) {
    if (m[0].length === 0) { ATTR.lastIndex++; continue }
    if (m[1].toLowerCase() !== 'href') continue
    const raw = m[2] ?? m[3] ?? m[4]
    if (raw === undefined) return null
    const quote = m[2] !== undefined ? '"' : m[3] !== undefined ? "'" : ''
    const whole = m[0]
    const valueEnd = m.index + whole.length - (quote ? 1 : 0)
    const valueStart = valueEnd - raw.length
    return { start: valueStart + 2, end: valueEnd + 2, value: raw, quote }
  }
  return null
}

/**
 * Walk every `<a href>` in `html`. For each trackable one, `replace(url)` is
 * asked for a substitute href; returning null keeps the original untouched.
 * `url` is the entity-decoded absolute http(s) target.
 */
export function mapTrackableLinks(
  html: string,
  rules: SkipRules,
  replace: (url: string) => string | null
): string {
  return html.replace(A_TAG, (tag) => {
    const href = findHref(tag)
    if (!href) return tag
    const url = normaliseTrackableUrl(decodeEntities(href.value))
    if (!url || !shouldTrack(url, rules)) return tag
    const next = replace(url)
    if (next === null) return tag
    const value = escapeAttr(next)
    // An unquoted value has no delimiters to rely on; the replacement is quoted.
    const quoted = href.quote === '' ? `"${value}"` : value
    return tag.slice(0, href.start) + quoted + tag.slice(href.end)
  })
}

/** The distinct URLs that would be rewritten, in order of first appearance. */
export function collectTrackableUrls(html: string, rules: SkipRules): string[] {
  const found = new Set<string>()
  mapTrackableLinks(html, rules, (url) => {
    found.add(url)
    return null
  })
  return [...found]
}

/** Append a 1×1 open pixel just before </body> (or at the end of a fragment). */
export function injectOpenPixel(html: string, pixelUrl: string): string {
  const img =
    `<img src="${escapeAttr(pixelUrl)}" width="1" height="1" alt="" ` +
    `style="display:block;width:1px;height:1px;border:0;opacity:0" />`
  const at = html.search(/<\/body\s*>/i)
  return at === -1 ? html + img : html.slice(0, at) + img + html.slice(at)
}

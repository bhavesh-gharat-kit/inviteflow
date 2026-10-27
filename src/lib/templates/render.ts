// lib/templates/render.ts — the merge-tag renderer.
//
// A small hand-written scanner. No eval, no Function constructor, no template
// engine: a tag is looked up by name in a fixed table, never evaluated, so a
// template (or a contact's data) cannot execute anything.
//
// Syntax
//   {{contact.city}}               value, HTML-escaped in the HTML body
//   {{contact.organisation|Team}}  value, or the fallback when it is blank
//   {{{contact.website}}}          RAW — inserted unescaped, on purpose
//
// Safety rules
//   • HTML mode escapes every {{ }} value (& < > " '). Contact data is
//     attacker-influenced in the general case. Only {{{ }}} inserts raw.
//   • Text mode (plain-text body, subject) does NOT escape: "Tom & Jerry" must
//     arrive as written, and escaping there would print "&amp;" to the reader.
//   • An unknown tag renders as EMPTY and is reported in `warnings` — the
//     literal "{{contact.nope}}" must never reach a recipient.
//   • A URL-ish value (contact.website, *_url) with a scheme other than
//     http / https / mailto / tel renders empty in HTML (no javascript: links).
//   • The subject is rendered as text and flattened to one line (header injection).

import { CUSTOM_PREFIX, isKnownPath } from '@/lib/templates/tags'

export type RenderMode = 'html' | 'text'

export interface RenderContact {
  email?: string | null
  name?: string | null
  organisation?: string | null
  phone?: string | null
  city?: string | null
  state?: string | null
  type?: string | null
  website?: string | null
  customFields?: Record<string, unknown> | null
}

export interface RenderContext {
  contact: RenderContact
  event?: { name?: string | null; startsAt?: Date | string | null; venue?: string | null } | null
  rsvpUrl?: string | null
  unsubscribeUrl?: string | null
  /**
   * 'preview' (default): event / link tags that have no value yet render a
   * visible placeholder, so the editor and test emails show where they go.
   * 'send': they render empty and are reported as warnings — phase 4's
   * dispatcher can refuse to send when any warning is present.
   */
  mode?: 'preview' | 'send'
}

export type WarningKind = 'unknown_tag' | 'missing_value' | 'blank_no_fallback' | 'unsafe_url' | 'malformed'

export interface RenderWarning {
  kind: WarningKind
  /** The tag path, or the offending text for 'malformed'. */
  tag: string
  message: string
}

export interface RenderResult {
  output: string
  warnings: RenderWarning[]
}

const PLACEHOLDERS: Record<string, string> = {
  'event.name': '[Event name]',
  'event.startsAt': '[Event date & time]',
  'event.venue': '[Event venue]',
  rsvp_url: 'https://example.invalid/rsvp/PREVIEW',
  unsubscribe_url: 'https://example.invalid/u/PREVIEW',
}

const URL_PATHS = new Set(['contact.website', 'rsvp_url', 'unsubscribe_url'])
const MAX_TAG_LENGTH = 200

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** No scheme (relative / "www.x.com"), or http, https, mailto, tel. Anything else is refused. */
export function isSafeUrl(value: string): boolean {
  const v = value.trim()
  // Browsers ignore tabs/newlines inside a scheme ("java\tscript:"), so strip them before looking.
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(v.replace(/[\u0000- ]/g, ''))
  return !m || ['http', 'https', 'mailto', 'tel'].includes(m[1].toLowerCase())
}

const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Kolkata' })

function asText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : dateFormat.format(value)
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return '' // objects / arrays: never stringify structure into an email
}

/** Look a known path up in the context. '' means "no value". Unknown paths never reach here. */
function lookup(path: string, ctx: RenderContext): string {
  const c = ctx.contact
  switch (path) {
    case 'contact.organisation': return asText(c.organisation)
    case 'contact.name': return asText(c.name)
    case 'contact.city': return asText(c.city)
    case 'contact.state': return asText(c.state)
    case 'contact.type': return asText(c.type)
    case 'contact.email': return asText(c.email)
    case 'contact.phone': return asText(c.phone)
    case 'contact.website': return asText(c.website)
    case 'event.name': return asText(ctx.event?.name)
    case 'event.startsAt': return asText(ctx.event?.startsAt)
    case 'event.venue': return asText(ctx.event?.venue)
    case 'rsvp_url': return asText(ctx.rsvpUrl)
    case 'unsubscribe_url': return asText(ctx.unsubscribeUrl)
  }
  if (path.startsWith(CUSTOM_PREFIX)) {
    const key = path.slice(CUSTOM_PREFIX.length).toLowerCase()
    const fields = c.customFields
    if (fields && typeof fields === 'object') {
      for (const [k, v] of Object.entries(fields)) if (k.trim().toLowerCase() === key) return asText(v)
    }
  }
  return ''
}

interface ParsedTag {
  path: string
  fallback: string | null
}

/** "contact.city | Pune" -> { path, fallback }. Returns null when the inside is not a valid tag. */
function parseTag(inner: string): ParsedTag | null {
  if (inner.length > MAX_TAG_LENGTH || /[{}\r\n]/.test(inner)) return null
  const bar = inner.indexOf('|')
  const path = (bar === -1 ? inner : inner.slice(0, bar)).trim()
  if (!/^[A-Za-z_][A-Za-z0-9_.\- ]*$/.test(path)) return null
  return { path, fallback: bar === -1 ? null : inner.slice(bar + 1).trim() }
}

interface Token {
  type: 'text' | 'tag'
  /** text: the literal; tag: the whole source, kept so a malformed tag can be reported. */
  value: string
  raw?: boolean
  tag?: ParsedTag | null
}

/** Split a body into literal text and tags. Single pass, no regex over the whole input. */
function tokenize(body: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  let textStart = 0
  const flushText = (end: number) => {
    if (end > textStart) tokens.push({ type: 'text', value: body.slice(textStart, end) })
  }

  while (i < body.length) {
    if (body[i] === '{' && body[i + 1] === '{') {
      const triple = body[i + 2] === '{'
      const open = triple ? '{{{' : '{{'
      const close = triple ? '}}}' : '}}'
      const end = body.indexOf(close, i + open.length)
      if (end !== -1) {
        flushText(i)
        const inner = body.slice(i + open.length, end)
        tokens.push({ type: 'tag', value: body.slice(i, end + close.length), raw: triple, tag: parseTag(inner) })
        i = end + close.length
        textStart = i
        continue
      }
      // Unterminated "{{": leave it as text; it is reported as malformed below.
      flushText(i)
      tokens.push({ type: 'tag', value: body.slice(i), raw: triple, tag: null })
      i = body.length
      textStart = i
      continue
    }
    i++
  }
  flushText(body.length)
  return tokens
}

export function render(body: string, ctx: RenderContext, mode: RenderMode): RenderResult {
  const warnings: RenderWarning[] = []
  const seen = new Set<string>() // one warning per (kind, tag), not per occurrence
  const warn = (w: RenderWarning) => {
    const key = `${w.kind}:${w.tag}`
    if (!seen.has(key)) {
      seen.add(key)
      warnings.push(w)
    }
  }
  const esc = (v: string) => (mode === 'html' ? escapeHtml(v) : v)

  let out = ''
  for (const t of tokenize(body)) {
    if (t.type === 'text') {
      out += t.value
      continue
    }
    const tag = t.tag
    if (!tag) {
      // Never emit the broken tag itself.
      warn({ kind: 'malformed', tag: t.value.slice(0, 40), message: `Malformed merge tag "${t.value.slice(0, 40)}" was removed` })
      continue
    }
    if (!isKnownPath(tag.path)) {
      warn({ kind: 'unknown_tag', tag: tag.path, message: `Unknown merge tag "${tag.path}" rendered as empty` })
      continue
    }

    let value = lookup(tag.path, ctx)

    if (value === '' && (ctx.mode ?? 'preview') === 'preview' && tag.path in PLACEHOLDERS) {
      value = PLACEHOLDERS[tag.path]
    } else if (value === '' && tag.path in PLACEHOLDERS) {
      warn({ kind: 'missing_value', tag: tag.path, message: `"${tag.path}" has no value for this message` })
    }

    // Links must not be able to run script, whatever the data says. Only checked
    // for HTML (where the value can land in an href); a text body is not executable.
    if (value !== '' && mode === 'html' && URL_PATHS.has(tag.path) && !isSafeUrl(value)) {
      warn({ kind: 'unsafe_url', tag: tag.path, message: `"${tag.path}" has a disallowed link scheme and was removed` })
      value = ''
    }

    if (value === '') {
      if (tag.fallback !== null && tag.fallback !== '') {
        out += t.raw ? tag.fallback : esc(tag.fallback)
        continue
      }
      if (tag.fallback === null && !(tag.path in PLACEHOLDERS)) {
        warn({ kind: 'blank_no_fallback', tag: tag.path, message: `"${tag.path}" is blank for this contact and has no fallback` })
      }
      continue
    }
    out += t.raw ? value : esc(value)
  }
  return { output: out, warnings }
}

export interface RenderedEmail {
  subject: string
  html: string
  text: string
  warnings: RenderWarning[]
}

/** Render a whole template for one recipient. */
export function renderTemplate(
  t: { subject: string; htmlBody: string; textBody: string },
  ctx: RenderContext
): RenderedEmail {
  const subject = render(t.subject, ctx, 'text')
  const html = render(t.htmlBody, ctx, 'html')
  const text = render(t.textBody, ctx, 'text')

  // Dedupe warnings that the same tag raised in more than one part.
  const all = [...subject.warnings, ...html.warnings, ...text.warnings]
  const uniq = new Map(all.map((w) => [`${w.kind}:${w.tag}`, w]))

  return {
    // A header must be one line: collapse any CR/LF a contact field could smuggle in.
    subject: subject.output.replace(/\s*[\r\n]+\s*/g, ' ').trim(),
    html: html.output,
    text: text.output,
    warnings: [...uniq.values()],
  }
}

export interface DiscoveredVariable {
  path: string
  known: boolean
  hasFallback: boolean
  raw: boolean
}

/** Every distinct tag a body uses, in order of first appearance — for the editor's "tags used" list. */
export function discoverVariables(body: string): DiscoveredVariable[] {
  const found = new Map<string, DiscoveredVariable>()
  for (const t of tokenize(body)) {
    if (t.type !== 'tag' || !t.tag) continue
    const prev = found.get(t.tag.path)
    found.set(t.tag.path, {
      path: t.tag.path,
      known: isKnownPath(t.tag.path),
      hasFallback: (prev?.hasFallback ?? false) || (t.tag.fallback !== null && t.tag.fallback !== ''),
      raw: (prev?.raw ?? false) || Boolean(t.raw),
    })
  }
  return [...found.values()]
}

/** Distinct tag paths across several parts of a template, sorted — what Template.variables stores. */
export function discoverTemplateVariables(parts: string[]): string[] {
  return [...new Set(parts.flatMap((p) => discoverVariables(p).map((v) => v.path)))].sort()
}

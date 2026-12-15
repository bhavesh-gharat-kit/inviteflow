// lib/whatsapp/render.ts — positional parameters for one recipient.
//
// A WhatsApp template's copy lives at Meta and is addressed by position:
// {{1}}, {{2}}, {{3}}. Nothing in that payload says what a position MEANS, so
// the mapping is ours and it lives in WaTemplate.paramMap — an ordered array of
// the same merge expressions the email templates use:
//
//   bodyText  "Hi {{1}}, {{2}} is on {{3}}. Reply YES to confirm."
//   paramMap  ["contact.name | there", "event.name", "event.startsAt"]
//
// so one contact record drives both channels and there is no second tag
// vocabulary to learn. The expressions are resolved by lib/templates/render,
// which already owns lookup, fallbacks, custom fields and the warning kinds;
// this module wraps each one in {{ }}, renders it in text mode, and then
// enforces the rules that are WhatsApp's alone.
//
// ---------------------------------------------------------------------------
// The three rules Meta enforces and SMTP does not
// ---------------------------------------------------------------------------
//   1. A parameter may not be empty. An empty string is not "a blank in the
//      sentence", it is error 132000 and the message does not go. This is the
//      single commonest way a WhatsApp campaign fails at scale: a template that
//      works for 9,800 contacts and fails for the 200 whose `name` is blank.
//      So a blank resolved value is reported as a BLOCKING problem, and
//      requireFallbacks() below is what the preview screen uses to catch it
//      before a launch rather than during one.
//   2. A parameter may not contain a newline, a tab, or four or more
//      consecutive spaces. Contact data imported from a spreadsheet carries all
//      three. They are collapsed here rather than rejected: the intent of
//      "Acme   Pvt\n Ltd" is obvious and refusing it would be pedantry.
//   3. Length. The body as RENDERED has a hard ceiling at Meta (1024
//      characters), and a single parameter carrying a 2,000-character custom
//      field would blow it. Parameters are truncated, visibly, at
//      MAX_PARAM_LENGTH.

import type { WaComponent, WaParameter } from '@/lib/whatsapp/client'
import { render, type RenderContext, type RenderWarning } from '@/lib/templates/render'
import { isKnownPath } from '@/lib/templates/tags'

/**
 * Per-parameter ceiling. Meta's limit is on the whole rendered body (1024);
 * this bounds one parameter so a long custom field cannot consume it alone.
 * 300 leaves room for the template's own words plus several parameters.
 */
export const MAX_PARAM_LENGTH = 300

/** Ellipsis, not a hard cut: a sentence that stops mid-word reads as a bug. */
function truncate(value: string): string {
  if (value.length <= MAX_PARAM_LENGTH) return value
  const cut = value.slice(0, MAX_PARAM_LENGTH - 1)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > MAX_PARAM_LENGTH - 60 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`
}

/**
 * Make a resolved value legal as a WhatsApp parameter.
 *
 * Rule 2 above, applied in one pass: every run of whitespace — including the
 * newlines and tabs that Meta rejects outright — becomes a single space.
 */
export function sanitiseParam(value: string): string {
  return truncate(value.replace(/\s+/g, ' ').trim())
}

export interface ResolvedParam {
  /** The merge expression, as stored in paramMap. */
  expression: string
  /** What it came to for this contact, after sanitising. '' means blank. */
  value: string
}

export interface RenderedParams {
  header: ResolvedParam[]
  body: ResolvedParam[]
  buttons: ResolvedParam[]
  /** From the shared renderer: unknown tags, blank values, malformed tags. */
  warnings: RenderWarning[]
  /**
   * Expressions that resolved to nothing. Non-empty means this message CANNOT
   * be sent — see rule 1. The caller decides whether that is a launch blocker
   * (the preview) or a skipped row (the dispatcher).
   */
  blank: string[]
}

/** Resolve one merge expression against one contact. */
function resolveOne(expression: string, ctx: RenderContext): { value: string; warnings: RenderWarning[] } {
  const trimmed = expression.trim()
  if (trimmed === '') return { value: '', warnings: [] }

  // A literal, for a parameter that is the same for every recipient: paramMap
  // entries are expressions, and quoting one makes it a constant without
  // needing a second field in the schema.
  if (/^(['"])[\s\S]*\1$/.test(trimmed)) {
    return { value: sanitiseParam(trimmed.slice(1, -1)), warnings: [] }
  }

  const { output, warnings } = render(`{{${trimmed}}}`, ctx, 'text')
  return { value: sanitiseParam(output), warnings }
}

export interface TemplateShape {
  /** Ordered expressions for the body's {{1}}…{{n}}. */
  paramMap: string[]
  /** Ordered expressions for a TEXT header's {{1}}. */
  headerParamMap?: string[]
  headerFormat?: 'NONE' | 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'VIDEO'
}

/**
 * Resolve every parameter a template needs for one recipient.
 *
 * `buttonParamMap` lives on the CAMPAIGN rather than the template, because a
 * dynamic URL button's suffix is a property of this send (which landing page,
 * which event) and not of the approved copy.
 */
export function renderParams(
  template: TemplateShape,
  ctx: RenderContext,
  options: { buttonParamMap?: string[] } = {}
): RenderedParams {
  const out: RenderedParams = { header: [], body: [], buttons: [], warnings: [], blank: [] }
  const seen = new Set<string>()

  const push = (into: ResolvedParam[], expression: string) => {
    const { value, warnings } = resolveOne(expression, ctx)
    into.push({ expression, value })
    for (const w of warnings) {
      const key = `${w.kind}:${w.tag}`
      if (!seen.has(key)) {
        seen.add(key)
        out.warnings.push(w)
      }
    }
    if (value === '') out.blank.push(expression)
  }

  // Header parameters only exist for a TEXT header; a media header is filled
  // from the campaign's headerMediaUrl instead.
  if ((template.headerFormat ?? 'NONE') === 'TEXT') {
    for (const e of template.headerParamMap ?? []) push(out.header, e)
  }
  for (const e of template.paramMap) push(out.body, e)
  for (const e of options.buttonParamMap ?? []) push(out.buttons, e)

  return out
}

/**
 * Turn resolved parameters into the `components` array the Cloud API takes.
 *
 * A component with no parameters is omitted entirely rather than sent empty:
 * Meta rejects `{ type: "body", parameters: [] }` as malformed, which is a
 * confusing failure for a template that simply has no variables.
 */
export function buildComponents(
  params: RenderedParams,
  options: { headerFormat?: 'NONE' | 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'VIDEO'; headerMediaUrl?: string | null; headerFilename?: string | null } = {}
): WaComponent[] {
  const components: WaComponent[] = []
  const format = options.headerFormat ?? 'NONE'

  if (format === 'TEXT' && params.header.length > 0) {
    components.push({ type: 'header', parameters: params.header.map((p) => textParam(p.value)) })
  } else if (format !== 'TEXT' && format !== 'NONE' && options.headerMediaUrl) {
    components.push({ type: 'header', parameters: [mediaParam(format, options.headerMediaUrl, options.headerFilename ?? null)] })
  }

  if (params.body.length > 0) {
    components.push({ type: 'body', parameters: params.body.map((p) => textParam(p.value)) })
  }

  // One component per button, each carrying its own index — Meta addresses
  // buttons positionally too, and a single component with several parameters
  // means something else entirely.
  params.buttons.forEach((p, index) => {
    components.push({ type: 'button', sub_type: 'url', index: String(index), parameters: [textParam(p.value)] })
  })

  return components
}

function textParam(text: string): WaParameter {
  return { type: 'text', text }
}

function mediaParam(format: 'IMAGE' | 'DOCUMENT' | 'VIDEO' | string, link: string, filename: string | null): WaParameter {
  switch (format) {
    case 'IMAGE':
      return { type: 'image', image: { link } }
    case 'VIDEO':
      return { type: 'video', video: { link } }
    default:
      return { type: 'document', document: { link, ...(filename ? { filename } : {}) } }
  }
}

// ---------------------------------------------------------------------------
// Static checks, before any contact is involved
// ---------------------------------------------------------------------------

/** How many {{n}} placeholders a template body (or header) actually declares. */
export function countPlaceholders(text: string): number {
  const found = new Set<number>()
  for (const m of text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) found.add(Number.parseInt(m[1], 10))
  // The count is the HIGHEST index, not the number of distinct ones: a body
  // using {{1}} and {{3}} needs three parameters, and Meta will say so.
  return found.size === 0 ? 0 : Math.max(...found)
}

export interface ParamMapProblem {
  kind: 'count' | 'unknown_tag' | 'no_fallback' | 'empty'
  message: string
}

/**
 * Check a paramMap against the template text it fills, without a contact.
 *
 * This is what the template editor and the launch preview both run. The
 * no_fallback check is the valuable one: an expression like `contact.name`
 * with no `| fallback` is a message that will fail for every contact whose
 * name is blank, and that is knowable now rather than at 2,000 messages in.
 */
export function checkParamMap(text: string, paramMap: string[], label = 'body'): ParamMapProblem[] {
  const problems: ParamMapProblem[] = []
  const needed = countPlaceholders(text)

  if (needed !== paramMap.length) {
    problems.push({
      kind: 'count',
      message: `The ${label} uses ${needed} placeholder${needed === 1 ? '' : 's'} but ${paramMap.length} ${paramMap.length === 1 ? 'is' : 'are'} mapped. Meta rejects a mismatch outright.`,
    })
  }

  paramMap.forEach((expression, i) => {
    const trimmed = expression.trim()
    const position = `${label} {{${i + 1}}}`

    if (trimmed === '') {
      problems.push({ kind: 'empty', message: `${position} has nothing mapped to it. A WhatsApp parameter may not be empty.` })
      return
    }
    // A quoted literal is always fine: it is never blank and never unknown.
    if (/^(['"])[\s\S]*\1$/.test(trimmed)) return

    const bar = trimmed.indexOf('|')
    const path = (bar === -1 ? trimmed : trimmed.slice(0, bar)).trim()
    const fallback = bar === -1 ? '' : trimmed.slice(bar + 1).trim()

    if (!isKnownPath(path)) {
      problems.push({ kind: 'unknown_tag', message: `${position} uses "${path}", which is not a merge tag.` })
      return
    }
    if (fallback === '') {
      problems.push({
        kind: 'no_fallback',
        message: `${position} is "${path}" with no fallback. Every contact whose ${path.replace('contact.', '')} is blank would fail to send — write it as "${path} | something".`,
      })
    }
  })

  return problems
}

/**
 * Substitute {{1}}…{{n}} with resolved values, for the preview screen.
 *
 * This is NOT what is sent — Meta renders the real message from its own copy of
 * the template and the parameters. It is how a human sees what a recipient will
 * read before authorising ten thousand of them, and it is built from the same
 * resolved values the send will carry, so the two cannot disagree.
 *
 * A position with no value is left visible as {{n}} rather than blanked: this
 * screen's job is to show problems, not to hide them.
 */
export function fillPlaceholders(text: string, values: string[]): string {
  return text.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, digits: string) => {
    const index = Number.parseInt(digits, 10) - 1
    const value = values[index]
    return value === undefined || value === '' ? whole : value
  })
}

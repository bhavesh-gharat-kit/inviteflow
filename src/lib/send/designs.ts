// lib/send/designs.ts — ready-made email designs for the "Send a message" wizard.
//
// Somebody who has never seen this app should not have to write HTML, learn
// {{merge | tags}}, or know that every email needs a plain-text twin. They pick a
// design, fill in a few plain boxes, and this module turns that into the HTML +
// text pair the template layer requires.
//
// Two rules keep that safe:
//
//   1. Everything a person types is ESCAPED. They cannot break the layout, and
//      they cannot inject a tag by typing braces — `{{` and `}}` are defused.
//      The only way to personalise is the friendly [name] / [organisation]
//      tokens, which this module maps onto real merge tags WITH a fallback, so
//      a contact with no name reads "Hi there," instead of "Hi ,".
//   2. The unsubscribe link is part of every design and cannot be removed. It is
//      what makes the one-click header and the /u/ page work.
//
// No imports from the server side, so the wizard can render a live preview in the
// browser with the same code that builds the saved template.

export type DesignId = 'invitation' | 'announcement' | 'letter'

export interface DesignContent {
  /** The big line at the top. Unused by the plain letter. */
  headline: string
  /** Plain text. A blank line starts a new paragraph. [name] etc. are allowed. */
  body: string
  /** Button label; the button is omitted when this or the link is empty. */
  buttonText: string
  buttonUrl: string
  /** Optional picture across the top, as a public https URL. */
  imageUrl: string
  /** Optional closing lines, e.g. "Regards,\nBhavesh". */
  signOff: string
  /** "Hi [name]," at the top of the message. */
  greet: boolean
}

export interface DesignDef {
  id: DesignId
  label: string
  blurb: string
  /** Starting text, so the page is never blank. */
  starter: { subject: string } & DesignContent
  /** Whether this design has a headline / image slot at all. */
  hasHeadline: boolean
  hasImage: boolean
}

export const DESIGNS: DesignDef[] = [
  {
    id: 'invitation',
    label: 'Invitation',
    blurb: 'A friendly invite with a big button — for events, webinars, tournaments.',
    hasHeadline: true,
    hasImage: true,
    starter: {
      subject: 'You are invited',
      headline: 'You are invited!',
      body: 'We would love to see you there.\n\nTap the button below for the date, time and place.',
      buttonText: 'See the details',
      buttonUrl: '',
      imageUrl: '',
      signOff: 'Warm regards,\nThe team',
      greet: true,
    },
  },
  {
    id: 'announcement',
    label: 'Announcement',
    blurb: 'News or an update with a headline — launches, offers, changes.',
    hasHeadline: true,
    hasImage: true,
    starter: {
      subject: 'Some news from us',
      headline: 'Some news from us',
      body: 'Here is what is new.\n\nWrite a few short paragraphs. Keep it simple — people read emails quickly.',
      buttonText: 'Read more',
      buttonUrl: '',
      imageUrl: '',
      signOff: 'Regards,\nThe team',
      greet: true,
    },
  },
  {
    id: 'letter',
    label: 'Plain letter',
    blurb: 'Looks like a normal email from a person. Often lands best in the inbox.',
    hasHeadline: false,
    hasImage: false,
    starter: {
      subject: 'A quick note',
      headline: '',
      body: 'I wanted to get in touch about…\n\nWrite it the way you would write to one person.',
      buttonText: '',
      buttonUrl: '',
      imageUrl: '',
      signOff: 'Regards,\nYour name',
      greet: true,
    },
  },
]

export function getDesign(id: string): DesignDef {
  return DESIGNS.find((d) => d.id === id) ?? DESIGNS[0]
}

// ---------------------------------------------------------------------------
// Friendly tokens → real merge tags
// ---------------------------------------------------------------------------

/**
 * What a person may type, and what it becomes. Every one carries a fallback: a
 * contact whose field is blank must still produce a sentence that reads well.
 */
export const FRIENDLY_TOKENS: { token: string; label: string; tag: string }[] = [
  { token: '[name]', label: 'Their name', tag: '{{contact.name | there}}' },
  { token: '[organisation]', label: 'Their organisation', tag: '{{contact.organisation | your organisation}}' },
  { token: '[city]', label: 'Their city', tag: '{{contact.city | your city}}' },
]

const UNSUBSCRIBE_TAG = '{{unsubscribe_url}}'

/** The same HTML-escaping the renderer expects for static text. */
function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Defuse anything that looks like a merge tag. Done BEFORE the friendly tokens
 * are expanded, so only the tags this module writes itself are ever live.
 */
function defuse(value: string): string {
  return value.replace(/\{\{/g, '{ {').replace(/\}\}/g, '} }')
}

function expandTokens(value: string): string {
  let out = value
  for (const t of FRIENDLY_TOKENS) out = out.split(t.token).join(t.tag)
  return out
}

/** Escape + defuse + expand — the one path user text takes into the HTML. */
function safeHtml(value: string): string {
  return expandTokens(esc(defuse(value)))
}

/** The plain-text path: no HTML escaping, but still defused and expanded. */
function safeText(value: string): string {
  return expandTokens(defuse(value))
}

function paragraphs(value: string): string[] {
  return value
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p !== '')
}

/** Only an http(s) URL may become a link or an image; anything else is dropped. */
export function cleanUrl(value: string): string {
  const v = value.trim()
  if (v === '') return ''
  try {
    const u = new URL(v)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : ''
  } catch {
    return ''
  }
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

export interface RenderedDesign {
  html: string
  text: string
}

export function renderDesign(designId: string, content: DesignContent): RenderedDesign {
  const design = getDesign(designId)
  const image = design.hasImage ? cleanUrl(content.imageUrl) : ''
  const link = cleanUrl(content.buttonUrl)
  const showButton = design.id !== 'letter' && content.buttonText.trim() !== '' && link !== ''
  const headline = design.hasHeadline ? content.headline.trim() : ''

  const bodyParas = paragraphs(content.body)
  const signLines = content.signOff
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')

  // ---- plain text: every message goes out multipart/alternative -----------
  const text: string[] = []
  if (headline) text.push(safeText(headline), '')
  if (content.greet) text.push(`Hi ${FRIENDLY_TOKENS[0].tag},`, '')
  for (const p of bodyParas) text.push(safeText(p), '')
  if (showButton) text.push(`${safeText(content.buttonText.trim())}: ${link}`, '')
  if (signLines.length) text.push(...signLines.map(safeText), '')
  text.push('--', `To stop getting these emails: ${UNSUBSCRIBE_TAG}`)

  // ---- HTML ---------------------------------------------------------------
  const unsubscribe =
    `<p style="margin:24px 0 0;font-size:12px;line-height:18px;color:#94a3b8;">` +
    `Do not want these emails? <a href="${UNSUBSCRIBE_TAG}" style="color:#94a3b8;">Unsubscribe</a>.</p>`

  const greeting = content.greet
    ? `<p style="margin:0 0 16px;font-size:16px;line-height:24px;">Hi ${FRIENDLY_TOKENS[0].tag},</p>`
    : ''
  const paras = bodyParas
    .map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:24px;">${safeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('')
  const sign = signLines.length
    ? `<p style="margin:24px 0 0;font-size:16px;line-height:24px;">${signLines.map(safeHtml).join('<br>')}</p>`
    : ''

  let inner: string
  if (design.id === 'letter') {
    // No chrome at all: it should look like a message a person typed.
    inner = `<div style="max-width:560px;margin:0 auto;padding:24px;font-family:${FONT};color:#0f172a;">${greeting}${paras}${sign}${unsubscribe}</div>`
  } else {
    const accent = design.id === 'invitation' ? '#4f46e5' : '#0f766e'
    const img = image
      ? `<img src="${esc(image)}" alt="" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0;">`
      : ''
    const head = headline
      ? `<h1 style="margin:0 0 16px;font-size:26px;line-height:32px;color:#0f172a;">${safeHtml(headline)}</h1>`
      : ''
    const button = showButton
      ? `<p style="margin:8px 0 0;"><a href="${esc(link)}" style="display:inline-block;padding:12px 24px;border-radius:8px;background:${accent};color:#ffffff;font-size:16px;font-weight:600;text-decoration:none;">${safeHtml(content.buttonText.trim())}</a></p>`
      : ''
    inner =
      `<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">` +
      img +
      `<div style="padding:32px;">${head}${greeting}${paras}${button}${sign}</div>` +
      `</div>` +
      `<div style="max-width:560px;margin:0 auto;padding:0 32px 24px;">${unsubscribe}</div>`
  }

  const html =
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>` +
    `<body style="margin:0;padding:24px 12px;background:${design.id === 'letter' ? '#ffffff' : '#f1f5f9'};font-family:${FONT};color:#0f172a;">` +
    inner +
    `</body></html>`

  return { html, text: text.join('\n') }
}

/** Plain-language problems with what has been typed, shown before the next step. */
export function contentProblems(subject: string, designId: string, content: DesignContent): string[] {
  const problems: string[] = []
  const design = getDesign(designId)

  if (subject.trim() === '') problems.push('Write a subject — it is the first thing people see.')
  if (content.body.trim() === '') problems.push('Write the message itself.')

  const wantsButton = design.id !== 'letter' && (content.buttonText.trim() !== '' || content.buttonUrl.trim() !== '')
  if (wantsButton) {
    if (content.buttonText.trim() === '') problems.push('The button needs a label, or clear the link to remove the button.')
    else if (cleanUrl(content.buttonUrl) === '') problems.push('The button link must start with https:// — or clear the label to remove the button.')
  }
  if (design.hasImage && content.imageUrl.trim() !== '' && cleanUrl(content.imageUrl) === '') {
    problems.push('The picture address must start with https://.')
  }
  return problems
}

/**
 * Fill the merge tags in a design's HTML with sample values, for the wizard's
 * live preview only. The saved template keeps the real tags; the real send goes
 * through the full renderer. This exists so the preview shows "Hi Asha," instead
 * of "Hi {{contact.name | there}},", without the browser loading the server-side
 * renderer.
 */
export function fillPreview(html: string): string {
  return html
    .split('{{contact.name | there}}').join('Asha')
    .split('{{contact.organisation | your organisation}}').join('Sample School')
    .split('{{contact.city | your city}}').join('Pune')
    .split(UNSUBSCRIBE_TAG).join('#')
}

// Run with:  npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { discoverVariables, discoverTemplateVariables, isSafeUrl, render, renderTemplate, type RenderContext } from '@/lib/templates/render'

const ctx = (contact: RenderContext['contact'], extra: Partial<RenderContext> = {}): RenderContext => ({ contact, ...extra })

test('XSS: a contact named <script>alert(1)</script> renders inert in the HTML body', () => {
  const evil = '<script>alert(1)</script>'
  const { output } = render('<p>Hello {{contact.organisation}}</p>', ctx({ organisation: evil }), 'html')
  assert.ok(!output.includes('<script'), output)
  assert.equal(output, '<p>Hello &lt;script&gt;alert(1)&lt;/script&gt;</p>')
})

test('XSS: quotes cannot break out of an attribute', () => {
  const { output } = render('<a title="{{contact.organisation}}">x</a>', ctx({ organisation: '" onmouseover="alert(1)' }), 'html')
  assert.equal(output, '<a title="&quot; onmouseover=&quot;alert(1)">x</a>')
  assert.ok(!/title="[^"]*"\s+onmouseover/.test(output))
})

test('XSS: the fallback is escaped too, and the escape also applies to subject-like HTML entities', () => {
  const { output } = render('{{contact.city|<b>Pune</b>}}', ctx({ city: '' }), 'html')
  assert.equal(output, '&lt;b&gt;Pune&lt;/b&gt;')
})

test('XSS: javascript: links never render, whatever the casing or hidden whitespace', () => {
  for (const url of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' java\tscript:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:x']) {
    const r = render('<a href="{{contact.website}}">w</a>', ctx({ website: url }), 'html')
    assert.equal(r.output, '<a href="">w</a>', url)
    assert.equal(r.warnings[0]?.kind, 'unsafe_url', url)
  }
  assert.equal(render('{{contact.website}}', ctx({ website: 'https://x.in/a?b=1&c=2' }), 'html').output, 'https://x.in/a?b=1&amp;c=2')
  assert.ok(isSafeUrl('www.example.com') && isSafeUrl('mailto:a@b.co') && !isSafeUrl('javascript:1'))
})

test('triple braces insert raw — deliberately', () => {
  const r = render('{{{contact.organisation}}} / {{contact.organisation}}', ctx({ organisation: '<b>A&B</b>' }), 'html')
  assert.equal(r.output, '<b>A&B</b> / &lt;b&gt;A&amp;B&lt;/b&gt;')
})

test('plain-text body is NOT escaped; HTML body is', () => {
  const c = ctx({ organisation: 'Tom & Jerry <Academy>' })
  assert.equal(render('Hi {{contact.organisation}}', c, 'text').output, 'Hi Tom & Jerry <Academy>')
  assert.equal(render('Hi {{contact.organisation}}', c, 'html').output, 'Hi Tom &amp; Jerry &lt;Academy&gt;')
})

test('a blank organisation renders the fallback, not an empty gap', () => {
  for (const blank of ['', '   ', null, undefined]) {
    const r = renderTemplate(
      { subject: 'Invitation for {{contact.organisation|Team}}', htmlBody: '<p>Dear {{contact.organisation|Team}},</p>', textBody: 'Dear {{contact.organisation|Team}},' },
      ctx({ organisation: blank })
    )
    assert.equal(r.subject, 'Invitation for Team')
    assert.equal(r.html, '<p>Dear Team,</p>')
    assert.equal(r.text, 'Dear Team,')
    assert.deepEqual(r.warnings, [])
  }
  // a present value wins over the fallback
  assert.equal(render('{{contact.organisation|Team}}', ctx({ organisation: 'Acme' }), 'text').output, 'Acme')
})

test('a blank value with no fallback renders empty and is reported', () => {
  const r = render('Dear {{contact.organisation}},', ctx({ organisation: '' }), 'text')
  assert.equal(r.output, 'Dear ,')
  assert.deepEqual(r.warnings.map((w) => w.kind), ['blank_no_fallback'])
})

test('an unknown tag renders empty with a warning — never the literal', () => {
  const r = renderTemplate(
    { subject: 'S {{contact.nope}}', htmlBody: '<p>{{contact.nope}}|{{ totally.bogus | x }}</p>', textBody: '{{contact.nope}}' },
    ctx({})
  )
  for (const s of [r.subject, r.html, r.text]) assert.ok(!s.includes('{{') && !s.includes('contact.nope'), s)
  assert.equal(r.html, '<p>|</p>') // not even the fallback: an unknown tag is empty
  assert.deepEqual(r.warnings.map((w) => `${w.kind}:${w.tag}`).sort(), ['unknown_tag:contact.nope', 'unknown_tag:totally.bogus'])
})

test('malformed tags are removed and reported, never sent', () => {
  const r = render('a {{contact.city b {{{contact.city}} c {{ }} d {{contact.city|Pune}}', ctx({ city: '' }), 'text')
  assert.ok(!r.output.includes('{{'), r.output)
  assert.ok(r.warnings.some((w) => w.kind === 'malformed'))
})

test('whitespace inside tags is tolerated', () => {
  assert.equal(render('{{  contact.city | Pune  }}', ctx({ city: '' }), 'text').output, 'Pune')
  assert.equal(render('{{ contact.city }}', ctx({ city: 'Kochi' }), 'text').output, 'Kochi')
})

test('custom fields are readable case-insensitively; objects never stringify', () => {
  const c = ctx({ customFields: { 'Team size': '10', nested: { a: 1 } as unknown as string } })
  assert.equal(render('{{contact.custom.team size}}', c, 'text').output, '10')
  assert.equal(render('[{{contact.custom.nested|-}}]', c, 'text').output, '[-]')
  assert.equal(render('{{contact.custom.}}', c, 'text').warnings[0].kind, 'unknown_tag')
})

test('event and link tags: placeholders in preview, empty + warning in send mode', () => {
  const body = '{{event.name}} {{rsvp_url}} {{unsubscribe_url}}'
  const preview = render(body, ctx({}), 'text')
  assert.ok(preview.output.includes('[Event name]') && preview.output.includes('/rsvp/PREVIEW'))
  assert.deepEqual(preview.warnings, [])

  const send = render(body, ctx({}, { mode: 'send' }), 'text')
  assert.equal(send.output.trim(), '')
  assert.deepEqual(send.warnings.map((w) => w.kind), ['missing_value', 'missing_value', 'missing_value'])

  const filled = render(body, ctx({}, { mode: 'send', event: { name: 'Hack & Code' }, rsvpUrl: 'https://x.in/r/abc', unsubscribeUrl: 'https://x.in/u/abc' }), 'html')
  assert.equal(filled.output, 'Hack &amp; Code https://x.in/r/abc https://x.in/u/abc')
})

test('event dates are formatted in IST', () => {
  const r = render('{{event.startsAt}}', ctx({}, { event: { startsAt: new Date('2026-11-14T04:30:00Z') } }), 'text')
  assert.match(r.output, /14 November 2026/)
  assert.match(r.output, /10:00/)
})

test('subject is one line: CR/LF from data cannot inject headers', () => {
  const r = renderTemplate({ subject: 'Hi {{contact.organisation}}', htmlBody: 'x', textBody: 'x' }, ctx({ organisation: 'A\r\nBcc: evil@x.com' }))
  assert.ok(!/[\r\n]/.test(r.subject))
  assert.equal(r.subject, 'Hi A Bcc: evil@x.com')
})

test('Devanagari passes through untouched', () => {
  const r = renderTemplate(
    { subject: 'आमंत्रण — {{contact.organisation|टीम}}', htmlBody: '<p>नमस्ते {{contact.organisation|टीम}}, Hello {{contact.city}}</p>', textBody: 'नमस्ते {{contact.organisation|टीम}}' },
    ctx({ organisation: '', city: 'पुणे' })
  )
  assert.equal(r.subject, 'आमंत्रण — टीम')
  assert.equal(r.html, '<p>नमस्ते टीम, Hello पुणे</p>')
})

test('a template is not re-scanned: values containing {{ }} are inserted literally, not evaluated', () => {
  const r = render('{{contact.organisation}}', ctx({ organisation: '{{contact.email}} {{{x}}}', email: 'secret@x.com' }), 'text')
  assert.equal(r.output, '{{contact.email}} {{{x}}}')
})

test('discoverVariables lists distinct tags, flags unknown ones and fallbacks', () => {
  const v = discoverVariables('{{contact.city|Pune}} {{contact.city}} {{{contact.website}}} {{nope}} {{event.name}}')
  assert.deepEqual(v.map((x) => x.path), ['contact.city', 'contact.website', 'nope', 'event.name'])
  assert.equal(v[0].hasFallback, true)
  assert.equal(v[1].raw, true)
  assert.equal(v[2].known, false)
  assert.deepEqual(discoverTemplateVariables(['{{b}}', '{{a}} {{b}}']), ['a', 'b'])
})

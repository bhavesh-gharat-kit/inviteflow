// The ready-made designs, tested through the REAL renderer.
//
// The wizard hides HTML and merge tags from the person writing the message, which
// means nothing they can type may be allowed to produce a broken or unsafe email.
// Each test here is a way a user could plausibly hurt themselves.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render, discoverVariables } from '@/lib/templates/render'
import { DESIGNS, FRIENDLY_TOKENS, cleanUrl, contentProblems, getDesign, renderDesign, type DesignContent } from '@/lib/send/designs'

const base: DesignContent = {
  headline: 'Hackathon 2026',
  body: 'Hello everyone.\n\nSee you there.',
  buttonText: 'Register',
  buttonUrl: 'https://example.com/register',
  imageUrl: '',
  signOff: 'Regards,\nTeam',
  greet: true,
}

const ctx = (name: string | null) => ({
  contact: { name, organisation: 'Acme', city: null },
  unsubscribeUrl: 'https://app.example/u/abc',
  mode: 'send' as const,
})

test('every design renders and contains the unsubscribe link in BOTH parts', () => {
  for (const d of DESIGNS) {
    const { html, text } = renderDesign(d.id, { ...base, ...d.starter, buttonUrl: 'https://example.com/x' })
    assert.ok(html.includes('{{unsubscribe_url}}'), `${d.id} html`)
    assert.ok(text.includes('{{unsubscribe_url}}'), `${d.id} text`)
  }
})

test('rendering produces no unknown-tag warnings, and the unsubscribe URL resolves', () => {
  for (const d of DESIGNS) {
    const { html, text } = renderDesign(d.id, { ...base, buttonUrl: 'https://example.com/x' })
    for (const [body, mode] of [[html, 'html'], [text, 'text']] as const) {
      const r = render(body, ctx('Asha'), mode)
      assert.deepEqual(r.warnings, [], `${d.id} ${mode}`)
      assert.ok(r.output.includes('https://app.example/u/abc'), `${d.id} ${mode} unsubscribe`)
      assert.ok(!r.output.includes('{{'), `${d.id} ${mode} left a raw tag`)
    }
  }
})

test('a contact with no name reads "Hi there," not "Hi ,"', () => {
  const { text } = renderDesign('letter', base)
  assert.ok(render(text, ctx(null), 'text').output.includes('Hi there,'))
  assert.ok(render(text, ctx('Asha'), 'text').output.includes('Hi Asha,'))
})

test('typing [name] personalises, with a fallback', () => {
  const { html } = renderDesign('letter', { ...base, greet: false, body: 'Dear [name], welcome to [organisation].' })
  assert.equal(render(html, ctx(null), 'html').output.includes('Dear there, welcome to Acme.'), true)
  assert.equal(render(html, ctx('Asha'), 'html').output.includes('Dear Asha, welcome to Acme.'), true)
})

test('typing braces cannot create a live tag', () => {
  // A user pasting {{contact.email}} or a malformed {{ must not be able to leak
  // a field they were not offered, or break the whole message.
  const { html, text } = renderDesign('letter', { ...base, body: 'Your email is {{contact.email}} and {{ oops' })
  const vars = discoverVariables(html).map((v) => v.path)
  assert.ok(!vars.includes('contact.email'), JSON.stringify(vars))
  assert.deepEqual(render(html, ctx('A'), 'html').warnings.filter((w) => w.kind === 'unknown_tag'), [])
  assert.ok(!text.includes('{{contact.email}}'))
})

test('HTML typed into any box is escaped, not executed', () => {
  const evil = '<script>alert(1)</script>'
  const { html } = renderDesign('invitation', { ...base, headline: evil, body: evil, buttonText: evil, signOff: evil })
  assert.ok(!html.includes('<script>'), html)
  assert.ok(html.includes('&lt;script&gt;'))
})

test('only http(s) addresses become links or images', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'ftp://x.test/a', 'not a url', '']) {
    assert.equal(cleanUrl(bad), '', bad)
  }
  assert.equal(cleanUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1')
  const { html } = renderDesign('invitation', { ...base, buttonUrl: 'javascript:alert(1)', imageUrl: 'javascript:alert(1)' })
  assert.ok(!html.includes('javascript:'), html)
})

test('a quote in the button link cannot break out of the attribute', () => {
  const { html } = renderDesign('invitation', { ...base, buttonUrl: 'https://example.com/"onmouseover="x' })
  assert.ok(!/href="[^"]*"\s*onmouseover/.test(html), html)
})

test('the button is dropped, not half-rendered, when its link is missing', () => {
  const { html, text } = renderDesign('invitation', { ...base, buttonUrl: '' })
  assert.ok(!html.includes('Register'))
  assert.ok(!text.includes('Register'))
})

test('the plain letter has no headline, button or image even if given', () => {
  const { html } = renderDesign('letter', { ...base, imageUrl: 'https://example.com/a.png' })
  assert.ok(!html.includes('<h1'))
  assert.ok(!html.includes('<img'))
  assert.ok(!html.includes('Register'))
})

test('blank lines make paragraphs and single newlines make line breaks', () => {
  const { html } = renderDesign('letter', { ...base, greet: false, body: 'One\nstill one\n\nTwo' })
  assert.equal((html.match(/<p style="margin:0 0 16px/g) ?? []).length, 2)
  assert.ok(html.includes('One<br>still one'))
})

test('plain-language problems are reported before the next step', () => {
  assert.ok(contentProblems('', 'invitation', base).some((p) => /subject/i.test(p)))
  assert.ok(contentProblems('Hi', 'invitation', { ...base, body: '  ' }).some((p) => /message/i.test(p)))
  assert.ok(contentProblems('Hi', 'invitation', { ...base, buttonUrl: 'example.com' }).some((p) => /https/.test(p)))
  assert.ok(contentProblems('Hi', 'invitation', { ...base, buttonText: '' }).some((p) => /label/i.test(p)))
  assert.deepEqual(contentProblems('Hi', 'invitation', base), [])
  // The letter has no button, so stray button fields are not an error.
  assert.deepEqual(contentProblems('Hi', 'letter', { ...base, buttonText: '', buttonUrl: 'junk' }), [])
})

test('unknown design ids fall back rather than crash', () => {
  assert.equal(getDesign('nope').id, DESIGNS[0].id)
  assert.ok(FRIENDLY_TOKENS.every((t) => t.tag.includes('|')), 'every token carries a fallback')
})

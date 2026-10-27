import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collectTrackableUrls, decodeEntities, injectOpenPixel, mapTrackableLinks, normaliseTrackableUrl } from './links'
import { generateToken, isTokenShape } from './tokens'

const BASE = 'https://mail.example.com'
const UNSUB = `${BASE}/u/${'A'.repeat(32)}`
const rules = { baseUrl: BASE, unsubscribeUrl: UNSUB }
const wrap = (url: string) => `https://t.example/${new URL(url).hostname}`

test('rewrites http(s) links and leaves everything else byte-identical', () => {
  const html = '<p>Hi <a href="https://a.com/x">go</a> and <a class="b" href=\'http://b.com\'>b</a></p>'
  const out = mapTrackableLinks(html, rules, wrap)
  assert.equal(out, '<p>Hi <a href="https://t.example/a.com">go</a> and <a class="b" href=\'https://t.example/b.com\'>b</a></p>')
})

test('does not rewrite mailto, tel, anchors, relative, javascript or data links', () => {
  const html = [
    '<a href="mailto:a@b.com">m</a>',
    '<a href="tel:+911234567890">t</a>',
    '<a href="#top">anchor</a>',
    '<a href="/relative">r</a>',
    '<a href="javascript:alert(1)">j</a>',
    '<a href=" java\tscript:alert(1)">j2</a>',
    '<a href="data:text/html,hi">d</a>',
    '<a href="ftp://x.com/f">f</a>',
    '<a name="x">no href</a>',
  ].join('')
  assert.equal(mapTrackableLinks(html, rules, () => 'https://t/x'), html)
  assert.deepEqual(collectTrackableUrls(html, rules), [])
})

test('does not rewrite the unsubscribe link, the RSVP link, or our own tracking routes', () => {
  // /rsvp/ joined this list in phase 6. Besides the redirect hop, that URL is
  // unique PER RECIPIENT, so tracking it would write one TrackedLink row per
  // invitee — a copy of the invitation list with every token in it.
  const html = `<a href="${UNSUB}">u</a><a href="${BASE}/api/t/c/x/y">c</a><a href="${BASE}/u/other">o</a><a href="${BASE}/rsvp/t">rsvp</a>`
  assert.deepEqual(collectTrackableUrls(html, rules), [])
  assert.equal(mapTrackableLinks(html, rules, () => 'https://t/x'), html)
})

test('decodes entities for storage and re-encodes the replacement', () => {
  const html = '<a href="https://a.com/?x=1&amp;y=2&#39;">q</a>'
  assert.deepEqual(collectTrackableUrls(html, rules), ["https://a.com/?x=1&y=2'"])
  const out = mapTrackableLinks(html, rules, () => 'https://t.example/c/T/S')
  assert.equal(out, '<a href="https://t.example/c/T/S">q</a>')
})

test('handles unquoted hrefs, > inside quoted attributes and href-like text in other attributes', () => {
  const unq = '<a href=https://a.com/p>x</a>'
  assert.equal(mapTrackableLinks(unq, rules, () => 'https://t/1'), '<a href="https://t/1">x</a>')

  const tricky = '<a title="a > b href=\'https://evil.com\'" href="https://real.com">x</a>'
  assert.deepEqual(collectTrackableUrls(tricky, rules), ['https://real.com'])

  const dataAttr = '<a data-href="https://nope.com" href="https://yes.com">x</a>'
  assert.deepEqual(collectTrackableUrls(dataAttr, rules), ['https://yes.com'])
})

test('leaves non-anchor tags alone, including <abbr> and <area href>', () => {
  const html = '<abbr title="x">A</abbr><area href="https://a.com"><img src="https://a.com/i.png"><link href="https://a.com/s.css">'
  assert.equal(mapTrackableLinks(html, rules, () => 'https://t/x'), html)
})

test('normaliseTrackableUrl', () => {
  assert.equal(normaliseTrackableUrl(' https://a.com/x '), 'https://a.com/x')
  assert.equal(normaliseTrackableUrl('HTTP://A.com'), 'HTTP://A.com')
  assert.equal(normaliseTrackableUrl('https://'), null)
  assert.equal(normaliseTrackableUrl('//a.com'), null)
  assert.equal(normaliseTrackableUrl(`https://a.com/${'x'.repeat(2100)}`), null)
})

test('decodeEntities', () => {
  assert.equal(decodeEntities('a&amp;b &lt;&gt; &quot;q&quot; &#x41;&#66; &bogus;'), 'a&b <> "q" AB &bogus;')
})

test('open pixel goes before </body>, or at the end of a fragment', () => {
  assert.match(injectOpenPixel('<html><body><p>x</p></body></html>', 'https://t/o/T'), /<p>x<\/p><img src="https:\/\/t\/o\/T"[^>]*\/><\/body>/)
  assert.match(injectOpenPixel('<p>x</p>', 'https://t/o/T'), /<p>x<\/p><img /)
})

test('tokens are random, url-safe, fixed length and carry no recipient information', () => {
  const a = generateToken()
  const b = generateToken()
  assert.notEqual(a, b)
  assert.ok(isTokenShape(a))
  assert.equal(a.length, 32)
  assert.ok(!isTokenShape('short'))
  assert.ok(!isTokenShape(`${a.slice(0, 31)}!`))
})

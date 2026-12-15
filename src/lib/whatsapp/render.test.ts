// Parameter resolution, which is where a WhatsApp send differs most from email.
//
// Three rules from the Cloud API drive all of this: a parameter may not be
// empty (error 132000), it may not contain a newline, tab or four consecutive
// spaces, and the number of parameters must match the template exactly. Each
// one is cheap to break and only visible as a failed send.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkParamMap, countPlaceholders, fillPlaceholders, MAX_PARAM_LENGTH, renderParams, sanitiseParam } from '@/lib/whatsapp/render'

test('newlines, tabs and runs of spaces are collapsed', () => {
  // Meta rejects all three outright, and a pasted CSV cell is full of them.
  assert.equal(sanitiseParam('Pune\nMaharashtra'), 'Pune Maharashtra')
  assert.equal(sanitiseParam('a\t\tb'), 'a b')
  assert.equal(sanitiseParam('a    b'), 'a b')
  assert.equal(sanitiseParam('  trimmed  '), 'trimmed')
})

test('a long value is truncated rather than rejected at Meta', () => {
  const out = sanitiseParam('x'.repeat(MAX_PARAM_LENGTH + 50))
  assert.ok(out.length <= MAX_PARAM_LENGTH, `${out.length} > ${MAX_PARAM_LENGTH}`)
})

test('the placeholder count is the highest index, not the distinct count', () => {
  assert.equal(countPlaceholders('Hi {{1}}, see you at {{2}}'), 2)
  assert.equal(countPlaceholders('no parameters here'), 0)
  // A body using {{1}} and {{3}} needs three parameters — Meta counts
  // positionally, so a two-entry map would be rejected.
  assert.equal(countPlaceholders('{{1}} and {{3}}'), 3)
  // The same index twice is still one parameter.
  assert.equal(countPlaceholders('{{1}} and {{1}}'), 1)
  assert.equal(countPlaceholders('{{ 1 }}'), 1)
})

test('a count mismatch is reported, because Meta refuses the send', () => {
  const problems = checkParamMap('Hi {{1}}, welcome to {{2}}', ['contact.name | there'])
  assert.ok(problems.some((p) => p.kind === 'count'))
})

test('an expression with no fallback is flagged before the send, not during it', () => {
  const problems = checkParamMap('Hi {{1}}', ['contact.name'])
  const noFallback = problems.find((p) => p.kind === 'no_fallback')
  assert.ok(noFallback, 'expected a no_fallback problem')
  assert.match(noFallback.message, /fail to send/)

  // With a fallback there is nothing to warn about.
  assert.deepEqual(checkParamMap('Hi {{1}}', ['contact.name | there']), [])
})

test('an unmapped position and an unknown tag are both caught', () => {
  assert.ok(checkParamMap('Hi {{1}}', ['']).some((p) => p.kind === 'empty'))
  assert.ok(checkParamMap('Hi {{1}}', ['contact.favourite_colour']).some((p) => p.kind === 'unknown_tag'))
})

test('a quoted literal is a constant, and never needs a fallback', () => {
  assert.deepEqual(checkParamMap('Hi {{1}}', ['"everyone"']), [])
  const rendered = renderParams({ paramMap: ['"everyone"'] }, { contact: {}, mode: 'send' })
  assert.equal(rendered.body[0].value, 'everyone')
  assert.deepEqual(rendered.blank, [])
})

test('a blank value is reported as blank, since that message cannot be sent', () => {
  const rendered = renderParams({ paramMap: ['contact.name'] }, { contact: { name: null }, mode: 'send' })
  assert.equal(rendered.body[0].value, '')
  assert.deepEqual(rendered.blank, ['contact.name'])
})

test('a fallback fills in for a contact whose field is empty', () => {
  const rendered = renderParams({ paramMap: ['contact.name | there'] }, { contact: { name: null }, mode: 'send' })
  assert.equal(rendered.body[0].value, 'there')
  assert.deepEqual(rendered.blank, [])
})

test('a resolved value is sanitised on the way out', () => {
  const rendered = renderParams({ paramMap: ['contact.name'] }, { contact: { name: 'Asha\nPatil' }, mode: 'send' })
  assert.equal(rendered.body[0].value, 'Asha Patil')
})

test('the preview leaves an unfilled position visible instead of blanking it', () => {
  // The preview screen's job is to show problems, not to hide them: a reader
  // authorising 10,000 messages has to see the gap.
  assert.equal(fillPlaceholders('Hi {{1}}, see {{2}}', ['Asha']), 'Hi Asha, see {{2}}')
  assert.equal(fillPlaceholders('Hi {{1}}', ['']), 'Hi {{1}}')
  assert.equal(fillPlaceholders('Hi {{1}}', ['Asha']), 'Hi Asha')
})

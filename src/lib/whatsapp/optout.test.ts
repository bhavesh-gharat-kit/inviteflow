// The opt-out matcher, tested in both directions.
//
// A missed STOP means messaging somebody who asked us not to — the thing that
// gets a WhatsApp number blocked and, repeated, the account restricted. A false
// positive silently removes a contact who was only using the word in passing.
// Both are expensive, so the rules get tests rather than trust.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchesOptOutKeyword } from '@/lib/whatsapp/optout'

/** The shipped default, as SETTING_SPECS resolves it. */
const KEYWORDS = ['stop', 'unsubscribe', 'opt out', 'remove me', 'band karo']

test('the bare keyword, in any casing or punctuation', () => {
  for (const body of ['STOP', 'stop', 'Stop.', '  stop  ', 'STOP!', 'stop!!!']) {
    assert.equal(matchesOptOutKeyword(body, KEYWORDS), true, body)
  }
})

test('politeness around the keyword does not hide it', () => {
  for (const body of ['please stop', 'Please STOP sending me messages', 'stop sending messages', 'remove me please', 'pls stop']) {
    assert.equal(matchesOptOutKeyword(body, KEYWORDS), true, body)
  }
})

test('a multi-word keyword matches as a set of words', () => {
  assert.equal(matchesOptOutKeyword('opt out', KEYWORDS), true)
  assert.equal(matchesOptOutKeyword('please opt me out', KEYWORDS), true)
  assert.equal(matchesOptOutKeyword('band karo', KEYWORDS), true)
})

test('the keyword in passing is not an opt-out', () => {
  // The expensive false positive: dropping somebody who is actually replying.
  for (const body of [
    'we will stop by your office tomorrow',
    'non-stop flights to Dubai please',
    'can you stop the music at 10pm',
    'is there a bus stop near the venue',
    'I would like to remove my colleague from the list', // not "remove me"
  ]) {
    assert.equal(matchesOptOutKeyword(body, KEYWORDS), false, body)
  }
})

test('an empty body, or no keywords configured, matches nothing', () => {
  assert.equal(matchesOptOutKeyword('', KEYWORDS), false)
  assert.equal(matchesOptOutKeyword(null, KEYWORDS), false)
  assert.equal(matchesOptOutKeyword(undefined, KEYWORDS), false)
  // Clearing the setting switches the automatic opt-out off rather than
  // falling back to a built-in list the admin cannot see.
  assert.equal(matchesOptOutKeyword('stop', []), false)
})

test('emoji and script outside Latin do not break normalisation', () => {
  assert.equal(matchesOptOutKeyword('stop 🙏', KEYWORDS), true)
  assert.equal(matchesOptOutKeyword('🙏', KEYWORDS), false)
  // Devanagari is left alone: it is neither punctuation nor a keyword here.
  assert.equal(matchesOptOutKeyword('कृपया रोकें', KEYWORDS), false)
})

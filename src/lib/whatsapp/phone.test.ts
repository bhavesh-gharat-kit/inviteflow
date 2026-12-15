// Run with: npm test
//
// The cases below are the shapes the real prospect list actually holds, plus
// the ones that MUST return null. The second group matters more than the first:
// a wrong guess here is a marketing message to a stranger.

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { formatPhone, fromWhatsAppNumber, maskPhone, normalisePhone, toWhatsAppNumber } from './phone'

const IN = { defaultCountryCode: '91' }

test('bare Indian mobile takes the default country code', () => {
  assert.equal(normalisePhone('9876543210', IN), '+919876543210')
  assert.equal(normalisePhone('98765 43210', IN), '+919876543210')
  assert.equal(normalisePhone('98765-43210', IN), '+919876543210')
})

test('trunk prefix is dropped, not treated as part of the number', () => {
  assert.equal(normalisePhone('09876543210', IN), '+919876543210')
  assert.equal(normalisePhone('0 98765 43210', IN), '+919876543210')
})

test('already international, in any of its spellings', () => {
  assert.equal(normalisePhone('+919876543210', IN), '+919876543210')
  assert.equal(normalisePhone('+91 98765 43210', IN), '+919876543210')
  assert.equal(normalisePhone('0091-9876543210', IN), '+919876543210')
  assert.equal(normalisePhone('919876543210', IN), '+919876543210')
})

test('a country code already present is never doubled', () => {
  // The bug this guards: prepending 91 to a number that starts with 91 gives
  // +91919876543210, which is a different (and possibly real) number.
  assert.equal(normalisePhone('919876543210', IN), '+919876543210')
  assert.equal(normalisePhone('+919876543210', IN), '+919876543210')
})

test('other countries are accepted on their own rules', () => {
  assert.equal(normalisePhone('+1 650 555 1234', IN), '+16505551234')
  assert.equal(normalisePhone('+971 50 123 4567', IN), '+971501234567')
  // A country we have no rule for passes on length alone.
  assert.equal(normalisePhone('+84 912 345 678', IN), '+84912345678')
})

test('extensions and extra numbers in one cell', () => {
  assert.equal(normalisePhone('9876543210 ext 204', IN), '+919876543210')
  assert.equal(normalisePhone('9876543210 / 9123456789', IN), '+919876543210')
  assert.equal(normalisePhone('9876543210, 9123456789', IN), '+919876543210')
})

test('an Indian landline with an STD code', () => {
  // 0120 is Noida; the full national number is still 10 digits.
  assert.equal(normalisePhone('(0120) 456 7890', IN), null, 'starts 1, not a mobile — refused')
})

test('nonsense returns null rather than a guess', () => {
  assert.equal(normalisePhone('', IN), null)
  assert.equal(normalisePhone(null, IN), null)
  assert.equal(normalisePhone(undefined, IN), null)
  assert.equal(normalisePhone('n/a', IN), null)
  assert.equal(normalisePhone('-', IN), null)
  assert.equal(normalisePhone('12345', IN), null, 'too short')
  assert.equal(normalisePhone('9876543210987654321', IN), null, 'over 15 digits')
  assert.equal(normalisePhone('1234567890', IN), null, 'Indian mobiles start 6-9')
  assert.equal(normalisePhone('5876543210', IN), null, 'Indian mobiles start 6-9')
})

test('a national number with no default country code is refused', () => {
  // An Indian mobile and a US number are both ten digits. Guessing is worse
  // than refusing.
  assert.equal(normalisePhone('9876543210', {}), null)
  assert.equal(normalisePhone('9876543210'), null)
  // Explicitly international still works without a default.
  assert.equal(normalisePhone('+919876543210', {}), '+919876543210')
})

test('round trip to and from the Cloud API wire format', () => {
  assert.equal(toWhatsAppNumber('+919876543210'), '919876543210')
  assert.equal(fromWhatsAppNumber('919876543210'), '+919876543210')
  assert.equal(fromWhatsAppNumber('+91 98765 43210'), '+919876543210')
  assert.equal(fromWhatsAppNumber('123'), null)
})

test('display helpers do not change the value', () => {
  assert.equal(formatPhone('+919876543210'), '+91 98765 43210')
  assert.equal(formatPhone('+16505551234'), '+1 650 555 1234')
  // A country with no rule is shown as it is stored, not split arbitrarily.
  assert.equal(formatPhone('+84912345678'), '+84912345678')
  // The mask must leave enough to recognise a number and not enough to dial it.
  const masked = maskPhone('+919876543210')
  assert.ok(masked.endsWith('3210'), masked)
  assert.ok(!masked.includes('98765'), masked)
})

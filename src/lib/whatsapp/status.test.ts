// Status ordering and error classification.
//
// Both encode decisions that are invisible until they go wrong: a webhook that
// arrives out of order must not walk a message backwards, and a failure must be
// retried, abandoned, or turned into an opt-out — never guessed at.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WaMessageStatus } from '@prisma/client'
import { canAdvance, classifyWaError, describeWaCode, parseWebhookStatus, waStatusRank } from '@/lib/whatsapp/status'

test('status only ever moves forward', () => {
  assert.equal(canAdvance(WaMessageStatus.SENT, WaMessageStatus.DELIVERED), true)
  assert.equal(canAdvance(WaMessageStatus.DELIVERED, WaMessageStatus.READ), true)
  // Meta retries its webhooks and does not promise order: a delivered receipt
  // arriving after the read receipt must not undo it.
  assert.equal(canAdvance(WaMessageStatus.READ, WaMessageStatus.DELIVERED), false)
  assert.equal(canAdvance(WaMessageStatus.DELIVERED, WaMessageStatus.SENT), false)
  // The same event twice is not an advance, which is what makes replaying the
  // whole webhook payload safe.
  assert.equal(canAdvance(WaMessageStatus.READ, WaMessageStatus.READ), false)
})

test('a failure outranks a read, so a late failure is not lost', () => {
  assert.ok(waStatusRank(WaMessageStatus.FAILED) > waStatusRank(WaMessageStatus.READ))
  assert.equal(canAdvance(WaMessageStatus.READ, WaMessageStatus.FAILED), true)
})

test('unknown webhook statuses are ignored, not guessed', () => {
  assert.equal(parseWebhookStatus('sent'), WaMessageStatus.SENT)
  assert.equal(parseWebhookStatus('DELIVERED'), WaMessageStatus.DELIVERED)
  assert.equal(parseWebhookStatus('read'), WaMessageStatus.READ)
  assert.equal(parseWebhookStatus('failed'), WaMessageStatus.FAILED)
  // "deleted" is a real Meta status with no sensible local meaning; recording
  // it as a failure would be a lie.
  assert.equal(parseWebhookStatus('deleted'), null)
  assert.equal(parseWebhookStatus('warp speed'), null)
})

test('an expired token stops the chunk instead of burning the queue', () => {
  const c = classifyWaError({ code: 190, message: 'Error validating access token' })
  assert.equal(c.fatal, true)
  assert.equal(c.retryable, false)
})

test('a number that is not on WhatsApp is undeliverable, not retryable', () => {
  const c = classifyWaError({ code: 131026, message: 'Message undeliverable' })
  assert.equal(c.undeliverable, true)
  assert.equal(c.retryable, false)
  assert.equal(c.fatal, false)
})

test("a per-user marketing limit is Meta's throttle, not our failure", () => {
  for (const code of [131049, 471]) {
    const c = classifyWaError({ code })
    assert.equal(c.perUserLimit, true, String(code))
    assert.equal(c.fatal, false, String(code))
  }
})

test('rate limits and server errors are retried', () => {
  assert.equal(classifyWaError({ code: 130429 }).retryable, true)
  assert.equal(classifyWaError({ httpStatus: 429 }).retryable, true)
  assert.equal(classifyWaError({ httpStatus: 503 }).retryable, true)
  // httpStatus 0 is this app's marker for a transport failure — DNS, TLS, a
  // timeout. Nothing reached Meta, so the message is still sendable.
  assert.equal(classifyWaError({ httpStatus: 0 }).retryable, true)
})

test('a rejected credential is fatal even without a Meta code', () => {
  assert.equal(classifyWaError({ httpStatus: 401 }).fatal, true)
  assert.equal(classifyWaError({ httpStatus: 403 }).fatal, true)
})

test('an unrecognised error is retried rather than written off', () => {
  // Abandoning a message on an error nobody has seen before loses a send that
  // might have worked; retrying it costs a backoff.
  const c = classifyWaError(new Error('something new'))
  assert.equal(c.retryable, true)
  assert.equal(c.fatal, false)
})

test('codes worth explaining have wording, the rest do not pretend to', () => {
  assert.match(String(describeWaCode(131026)), /not a WhatsApp user/)
  assert.equal(describeWaCode(999999), null)
  assert.equal(describeWaCode(null), null)
})

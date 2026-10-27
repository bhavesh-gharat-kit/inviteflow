// The rulebook for "who gets emailed again", tested without a database.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addDays, decide, endAfterAdvance, IN_FLIGHT_RECHECK_MS, type Snapshot } from './decide'

const NOW = new Date('2026-10-27T10:00:00Z')

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    now: NOW,
    currentStep: 0,
    stepsEnqueued: 0,
    stepCount: 2,
    maxFollowUps: 3,
    step: { offsetDays: 0, condition: 'ALWAYS' },
    contact: { exists: true, archived: false, hasEmail: true },
    suppression: null,
    hasEvent: true,
    answered: false,
    lastFollowUp: null,
    opened: false,
    clicked: false,
    ...over,
  }
}

test('a clean contact with an ALWAYS step is sent', () => {
  assert.deepEqual(decide(snap()), { kind: 'send' })
})

test('every kind of suppression stops, with the right reason', () => {
  assert.deepEqual(decide(snap({ suppression: 'UNSUBSCRIBED' })), { kind: 'stop', reason: 'UNSUBSCRIBED' })
  assert.deepEqual(decide(snap({ suppression: 'BOUNCED' })), { kind: 'stop', reason: 'BOUNCED' })
  assert.deepEqual(decide(snap({ suppression: 'OTHER' })), { kind: 'stop', reason: 'SUPPRESSED' })
})

test('an unavailable contact stops', () => {
  assert.deepEqual(decide(snap({ contact: { exists: false, archived: false, hasEmail: true } })), { kind: 'stop', reason: 'CONTACT_UNAVAILABLE' })
  assert.deepEqual(decide(snap({ contact: { exists: true, archived: true, hasEmail: true } })), { kind: 'stop', reason: 'CONTACT_UNAVAILABLE' })
  assert.deepEqual(decide(snap({ contact: { exists: true, archived: false, hasEmail: false } })), { kind: 'stop', reason: 'CONTACT_UNAVAILABLE' })
})

test('an RSVP stops the sequence', () => {
  assert.deepEqual(decide(snap({ answered: true })), { kind: 'stop', reason: 'RSVP' })
})

test('a stop outranks a defer: an unsubscribed contact with a mail in flight is stopped, not waited for', () => {
  const d = decide(snap({ suppression: 'UNSUBSCRIBED', lastFollowUp: { status: 'PENDING', sentAt: null } }))
  assert.deepEqual(d, { kind: 'stop', reason: 'UNSUBSCRIBED' })
})

test('a failed follow-up stops the sequence rather than trying the next step', () => {
  assert.deepEqual(decide(snap({ currentStep: 1, lastFollowUp: { status: 'FAILED', sentAt: null } })), { kind: 'stop', reason: 'DELIVERY_FAILED' })
})

test('no step left means finished', () => {
  assert.deepEqual(decide(snap({ currentStep: 2, step: null })), { kind: 'stop', reason: 'FINISHED' })
})

test('the follow-up ceiling stops even when steps remain', () => {
  assert.deepEqual(decide(snap({ currentStep: 2, stepCount: 5, stepsEnqueued: 2, maxFollowUps: 2 })), { kind: 'stop', reason: 'MAX_FOLLOWUPS' })
})

test('one follow-up in flight at a time', () => {
  for (const status of ['PENDING', 'CLAIMED'] as const) {
    const d = decide(snap({ currentStep: 1, stepsEnqueued: 1, lastFollowUp: { status, sentAt: null } }))
    assert.equal(d.kind, 'defer')
    if (d.kind === 'defer') {
      assert.equal(d.why, 'in-flight')
      assert.equal(d.until.getTime(), NOW.getTime() + IN_FLIGHT_RECHECK_MS)
    }
  }
})

test('the offset counts from when the previous mail was SENT', () => {
  const sentAt = new Date('2026-10-26T10:00:00Z')
  const step = { offsetDays: 3, condition: 'ALWAYS' as const }
  const early = decide(snap({ currentStep: 1, stepsEnqueued: 1, step, lastFollowUp: { status: 'SENT', sentAt } }))
  assert.equal(early.kind, 'defer')
  if (early.kind === 'defer') assert.equal(early.until.getTime(), addDays(sentAt, 3).getTime())

  const later = decide(snap({ now: addDays(sentAt, 3), currentStep: 1, stepsEnqueued: 1, step, lastFollowUp: { status: 'SENT', sentAt } }))
  assert.deepEqual(later, { kind: 'send' })
})

test('NO_OPEN skips an opener and sends to a non-opener', () => {
  const step = { offsetDays: 0, condition: 'NO_OPEN' as const }
  assert.equal(decide(snap({ step, opened: true })).kind, 'skip')
  assert.deepEqual(decide(snap({ step, opened: false, clicked: true })), { kind: 'send' })
})

test('NO_CLICK skips a clicker', () => {
  const step = { offsetDays: 0, condition: 'NO_CLICK' as const }
  assert.equal(decide(snap({ step, clicked: true })).kind, 'skip')
  assert.deepEqual(decide(snap({ step, opened: true })), { kind: 'send' })
})

test('NO_RSVP sends when there is an event and no answer, skips when there is no event to check', () => {
  const step = { offsetDays: 0, condition: 'NO_RSVP' as const }
  assert.deepEqual(decide(snap({ step })), { kind: 'send' })
  assert.equal(decide(snap({ step, hasEvent: false })).kind, 'skip')
})

test('endAfterAdvance: finished beats the ceiling; neither means keep going', () => {
  assert.equal(endAfterAdvance({ currentStep: 2, stepCount: 2, stepsEnqueued: 2, maxFollowUps: 2 }), 'FINISHED')
  assert.equal(endAfterAdvance({ currentStep: 1, stepCount: 3, stepsEnqueued: 1, maxFollowUps: 1 }), 'MAX_FOLLOWUPS')
  assert.equal(endAfterAdvance({ currentStep: 1, stepCount: 3, stepsEnqueued: 1, maxFollowUps: 3 }), null)
})

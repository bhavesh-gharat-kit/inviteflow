import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BounceType } from '@prisma/client'
import { classifyBounce } from './classify'

const type = (input: Parameters<typeof classifyBounce>[0]) => classifyBounce(input).type
const reason = (input: Parameters<typeof classifyBounce>[0]) => classifyBounce(input).reason

// ───────────────────────────────────────────────────────────────────────────
// The only route to a suppression: a permanent failure that says the address
// itself is wrong.
// ───────────────────────────────────────────────────────────────────────────

test('5.1.1 with "user unknown" is HARD', () => {
  assert.equal(
    type({ statusCode: '5.1.1', smtpCode: 550, action: 'failed', diagnostic: 'smtp; 550 5.1.1 <a@b.com>: Recipient address rejected: User unknown' }),
    BounceType.HARD
  )
})

test('the 5.1.x subclass is HARD even with no usable diagnostic text', () => {
  assert.equal(type({ statusCode: '5.1.1', action: 'failed', diagnostic: null }), BounceType.HARD)
  assert.equal(type({ statusCode: '5.1.2', action: 'failed', diagnostic: null }), BounceType.HARD)
  assert.equal(type({ statusCode: '5.1.3', action: 'failed', diagnostic: null }), BounceType.HARD)
})

test('5.1.0 is NOT hard: it is the generic "other address status", not "no such user"', () => {
  assert.equal(type({ statusCode: '5.1.0', action: 'failed', diagnostic: 'smtp; 550 Administrative prohibition' }), BounceType.SOFT)
})

test('a hard phrase with no enhanced status still needs an SMTP code', () => {
  assert.equal(type({ smtpCode: 550, diagnostic: '550 No such user here', action: 'failed' }), BounceType.HARD)
  // Prose alone, no code anywhere: not enough to delete an address over.
  assert.equal(type({ diagnostic: 'The user does not exist', action: 'failed' }), BounceType.SOFT)
  assert.match(reason({ diagnostic: 'The user does not exist', action: 'failed' }), /not enough on its own/)
})

// ───────────────────────────────────────────────────────────────────────────
// Everything temporary
// ───────────────────────────────────────────────────────────────────────────

test('4.x.x is SOFT', () => {
  assert.equal(type({ statusCode: '4.2.2', smtpCode: 452, action: 'failed', diagnostic: 'smtp; 452 Mailbox full' }), BounceType.SOFT)
  assert.equal(type({ statusCode: '4.4.1', action: 'failed', diagnostic: 'connection timed out' }), BounceType.SOFT)
})

test('Action: delayed is SOFT whatever else the report says', () => {
  // A "delayed" report is the mail server saying it is still trying. Treating
  // it as final would suppress addresses that are about to work.
  assert.equal(type({ statusCode: '4.4.7', action: 'delayed', diagnostic: 'retry timeout exceeded' }), BounceType.SOFT)
  assert.equal(type({ statusCode: '5.1.1', action: 'delayed', diagnostic: 'user unknown' }), BounceType.SOFT)
})

test('a bare 4xx SMTP code with no enhanced status is SOFT', () => {
  assert.equal(type({ smtpCode: 450, action: 'failed', diagnostic: '450 Requested action aborted' }), BounceType.SOFT)
})

// ───────────────────────────────────────────────────────────────────────────
// The dangerous middle: permanent codes that are NOT about the address.
// Getting these wrong is what quietly destroys a contact list.
// ───────────────────────────────────────────────────────────────────────────

test('a full mailbox is SOFT even when reported as 5.2.2', () => {
  const input = { statusCode: '5.2.2', smtpCode: 552, action: 'failed', diagnostic: 'smtp; 552 5.2.2 Mailbox full' }
  assert.equal(type(input), BounceType.SOFT)
  assert.match(reason(input), /mailbox full/)
})

test('a 5.7.x policy rejection is SOFT — the server refused us, not the address', () => {
  // This is the one that matters most. A provider that starts blocking the
  // sending domain answers 5.7.1 for every recipient; suppressing on it would
  // delete the whole list at exactly the moment the addresses are still good.
  for (const code of ['5.7.1', '5.7.0', '5.7.26', '5.7.509']) {
    assert.equal(type({ statusCode: code, smtpCode: 550, action: 'failed', diagnostic: `smtp; 550 ${code} Message rejected` }), BounceType.SOFT, code)
  }
})

test('a spam/blocklist rejection is SOFT even dressed as 5.1.1', () => {
  assert.equal(
    type({ statusCode: '5.1.1', smtpCode: 550, action: 'failed', diagnostic: 'smtp; 550 Message rejected: listed on a blocklist' }),
    BounceType.SOFT
  )
})

test('a message too large is SOFT', () => {
  assert.equal(type({ statusCode: '5.3.4', smtpCode: 552, action: 'failed', diagnostic: 'smtp; 552 Message size exceeds maximum' }), BounceType.SOFT)
  assert.equal(type({ statusCode: '5.2.3', action: 'failed', diagnostic: 'message too big' }), BounceType.SOFT)
})

test('over-quota wording wins over a 5.x.x code', () => {
  assert.equal(type({ statusCode: '5.0.0', smtpCode: 550, action: 'failed', diagnostic: 'smtp; 550 user is over quota' }), BounceType.SOFT)
})

test('a bare 5.0.0 with nothing useful is SOFT, not HARD', () => {
  const input = { statusCode: '5.0.0', smtpCode: 550, action: 'failed', diagnostic: 'smtp; 550 Delivery failed' }
  assert.equal(type(input), BounceType.SOFT)
  assert.match(reason(input), /does not say the address is wrong/)
})

test('rate limiting is SOFT', () => {
  assert.equal(type({ statusCode: '5.4.5', action: 'failed', diagnostic: 'Daily user sending quota exceeded' }), BounceType.SOFT)
  assert.equal(type({ smtpCode: 550, action: 'failed', diagnostic: '550 Too many connections, please throttle' }), BounceType.SOFT)
})

// ───────────────────────────────────────────────────────────────────────────
// Not failures at all
// ───────────────────────────────────────────────────────────────────────────

test('a successful DSN is not a bounce', () => {
  for (const action of ['delivered', 'relayed', 'expanded']) {
    assert.equal(type({ statusCode: '2.0.0', action, diagnostic: 'smtp; 250 OK' }), BounceType.UNKNOWN, action)
  }
})

test('nothing to go on is UNKNOWN, never HARD', () => {
  assert.equal(type({}), BounceType.UNKNOWN)
  assert.equal(type({ action: 'failed', diagnostic: 'Delivery to the following recipients failed.' }), BounceType.UNKNOWN)
})

test('no input ever produces HARD without both a permanent code and an address reason', () => {
  // A property-style sweep: the classifier must never reach HARD from a 4.x.x
  // code, a delayed action, or an empty diagnostic with no code.
  const statuses = [null, '', '4.0.0', '4.2.2', '4.4.1', '2.0.0', '5.0.0', '5.2.2', '5.7.1', '5.3.0']
  const actions = [null, 'failed', 'delayed', 'delivered']
  const texts = [null, '', 'temporary failure', 'mailbox full', 'try again later', 'Delivery failed']
  for (const statusCode of statuses) {
    for (const action of actions) {
      for (const diagnostic of texts) {
        const got = type({ statusCode, action, diagnostic })
        assert.notEqual(got, BounceType.HARD, `${statusCode} / ${action} / ${diagnostic} should not be HARD`)
      }
    }
  }
})

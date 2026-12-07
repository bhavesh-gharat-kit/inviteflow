// Tests for the settings schema's number bounds. Node's built-in runner: `npm test`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSettingsSchema } from './settings'

const schema = buildSettingsSchema({
  authMaxFailedAttempts: { type: 'int', min: 1, max: 100 },
  sendDelayMs: { type: 'int', min: 0, max: 600000 },
  plainInt: { type: 'int' },
})

test('values inside the range pass, and blank still means "use the default"', () => {
  assert.ok(schema.safeParse({ authMaxFailedAttempts: '5', sendDelayMs: '0' }).success)
  assert.ok(schema.safeParse({ authMaxFailedAttempts: '' }).success)
  assert.ok(schema.safeParse({ authMaxFailedAttempts: '100' }).success)
})

test('values outside the range are rejected with the allowed range', () => {
  const zero = schema.safeParse({ authMaxFailedAttempts: '0' })
  assert.equal(zero.success, false)
  assert.match(zero.error!.issues[0].message, /between 1 and 100/)
  assert.equal(schema.safeParse({ sendDelayMs: '600001' }).success, false)
})

test('an int with no bounds keeps the old rule', () => {
  assert.ok(schema.safeParse({ plainInt: '0' }).success)
  assert.equal(schema.safeParse({ plainInt: '-1' }).success, false)
})

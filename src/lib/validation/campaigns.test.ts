import { test } from 'node:test'
import assert from 'node:assert/strict'
import { campaignInputSchema } from './campaigns'

// What react-hook-form actually submits: untouched inputs are '' rather than absent.
const form = { name: 'Invite', templateId: 't1', listIds: ['l1'], sendMode: 'now', scheduledAt: '' }

test('"Send now" accepts the blank, hidden schedule field', () => {
  const r = campaignInputSchema.safeParse(form)
  assert.equal(r.success, true, r.error?.message)
  assert.equal(r.data?.scheduledAt, null)
})

test('"Schedule" with no date is still refused, on the date field', () => {
  const r = campaignInputSchema.safeParse({ ...form, sendMode: 'schedule' })
  assert.equal(r.success, false)
  assert.deepEqual(r.error?.issues.map((i) => i.path.join('.')), ['scheduledAt'])
})

test('blank throttle overrides mean "use the global setting", not 0', () => {
  const r = campaignInputSchema.safeParse({ ...form, delayMsOverride: '', batchSizeOverride: '' })
  assert.equal(r.success, true, r.error?.message)
  assert.equal(r.data?.delayMsOverride, null)
  assert.equal(r.data?.batchSizeOverride, null)
})

test('real values are still coerced', () => {
  const r = campaignInputSchema.safeParse({ ...form, sendMode: 'schedule', scheduledAt: '2027-01-05T10:30', delayMsOverride: '0' })
  assert.equal(r.success, true, r.error?.message)
  assert.ok(r.data?.scheduledAt instanceof Date)
  assert.equal(r.data?.delayMsOverride, 0)
})

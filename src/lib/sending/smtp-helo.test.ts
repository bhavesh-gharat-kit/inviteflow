import { test } from 'node:test'
import assert from 'node:assert/strict'
import { smtpHeloName } from './smtp'

test('SMTP_HELO_NAME wins over NEXTAUTH_URL', () => {
  assert.equal(
    smtpHeloName({ SMTP_HELO_NAME: ' mx.example.com ', NEXTAUTH_URL: 'https://app.example.com' }),
    'mx.example.com',
  )
})

test('falls back to the host of NEXTAUTH_URL', () => {
  assert.equal(smtpHeloName({ NEXTAUTH_URL: 'https://inviteflow.kumarinfotech.com/x' }), 'inviteflow.kumarinfotech.com')
})

test('ignores dotless and unparseable values', () => {
  assert.equal(smtpHeloName({ NEXTAUTH_URL: 'http://localhost:3100' }), undefined)
  assert.equal(smtpHeloName({ NEXTAUTH_URL: 'not a url' }), undefined)
  assert.equal(smtpHeloName({}), undefined)
})

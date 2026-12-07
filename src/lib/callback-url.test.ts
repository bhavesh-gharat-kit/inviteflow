// Tests for the post-sign-in redirect. Node's built-in runner: `npm test`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { safeCallbackPath } from './callback-url'

const origin = 'http://localhost:3100'

test('a same-origin absolute URL (what NextAuth sends) becomes its path', () => {
  assert.equal(safeCallbackPath('http://localhost:3100/campaigns', origin), '/campaigns')
  assert.equal(safeCallbackPath('http://localhost:3100/contacts?q=a&page=2#x', origin), '/contacts?q=a&page=2#x')
})

test('a relative path is kept', () => {
  assert.equal(safeCallbackPath('/events/abc', origin), '/events/abc')
})

test('another origin, protocol-relative or other schemes fall back to the dashboard', () => {
  assert.equal(safeCallbackPath('https://evil.example/phish', origin), '/dashboard')
  assert.equal(safeCallbackPath('//evil.example/phish', origin), '/dashboard')
  assert.equal(safeCallbackPath('http://localhost:3101/campaigns', origin), '/dashboard')
  assert.equal(safeCallbackPath('javascript:alert(1)', origin), '/dashboard')
})

test('missing values and a loop back to /login fall back to the dashboard', () => {
  assert.equal(safeCallbackPath(null, origin), '/dashboard')
  assert.equal(safeCallbackPath('', origin), '/dashboard')
  assert.equal(safeCallbackPath('http://localhost:3100/login?x=1', origin), '/dashboard')
  assert.equal(safeCallbackPath('/login', origin), '/dashboard')
})

/* eslint-disable */
// Tiny API test harness used by the e2e scripts in this folder.
// Usage: import { client, check, report } from './lib.mjs'
import { writeFileSync } from 'node:fs'

export const BASE = process.env.BASE ?? 'http://localhost:3100'
export const PASSWORD = 'QaTest-Pass1234'
const results = []

export async function client(email, password = PASSWORD) {
  const jar = new Map()
  const store = (res) => {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [kv] = c.split(';')
      const i = kv.indexOf('=')
      jar.set(kv.slice(0, i), kv.slice(i + 1))
    }
  }
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
  const call = async (method, path, body, opts = {}) => {
    const headers = { cookie: cookie(), ...(opts.headers ?? {}) }
    let payload = body
    if (body !== undefined && !(body instanceof FormData) && typeof body !== 'string') {
      headers['content-type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    const res = await fetch(BASE + path, { method, headers, body: payload, redirect: 'manual' })
    store(res)
    const text = await res.text()
    let json
    try { json = JSON.parse(text) } catch { json = undefined }
    return { status: res.status, json, text, headers: res.headers }
  }
  const api = {
    get: (p, o) => call('GET', p, undefined, o),
    post: (p, b, o) => call('POST', p, b, o),
    patch: (p, b, o) => call('PATCH', p, b, o),
    put: (p, b, o) => call('PUT', p, b, o),
    del: (p, b, o) => call('DELETE', p, b, o),
  }
  if (email) {
    const csrf = (await api.get('/api/auth/csrf')).json.csrfToken
    const form = new URLSearchParams({ csrfToken: csrf, email, password, json: 'true' })
    const res = await call('POST', '/api/auth/callback/credentials', form.toString(), {
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    })
    api.loginStatus = res.status
  }
  return api
}

/** Record one check. `id` groups results in the report, `ok` is pass/fail. */
export function check(id, title, ok, detail = '') {
  results.push({ id, title, ok: !!ok, detail: String(detail).slice(0, 300) })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${title}${ok ? '' : '  -> ' + String(detail).slice(0, 200)}`)
}

export function report(file) {
  writeFileSync(new URL(file, import.meta.url), JSON.stringify(results, null, 2))
  const f = results.filter((r) => !r.ok)
  console.log(`\n${results.length - f.length}/${results.length} passed`)
}

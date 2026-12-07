/* eslint-disable */
import { client, check, report, BASE } from './lib.mjs'
const admin = await client('qa-admin@example.test')
const mgr = await client('qa-manager@example.test')
const viewer = await client('qa-viewer@example.test')
const anon = await client(null)
const ts = Date.now()

// ── AUTH ────────────────────────────────────────────────
const bad = await client('qa-admin@example.test', 'wrong-pass-123')
check('AUTH-01', 'wrong password rejected (401)', bad.loginStatus === 401, bad.loginStatus)
const unk = await client('nobody@example.test', 'wrong-pass-123')
check('AUTH-02', 'unknown email gives same status as wrong password', unk.loginStatus === bad.loginStatus, unk.loginStatus)
const up = await client('QA-ADMIN@Example.TEST')
check('AUTH-03', 'email is case-insensitive at login', up.loginStatus === 200, up.loginStatus)
const sp = await client('  qa-admin@example.test  ')
check('AUTH-04', 'email with surrounding spaces still logs in', sp.loginStatus === 200, sp.loginStatus)
const sess = await admin.get('/api/auth/session')
check('AUTH-05', 'session endpoint returns user + role, no password hash', sess.json?.user?.role === 'ADMIN' && !/hash|passwordHash/i.test(sess.text), sess.text)

// lockout: use a throwaway account
await admin.post('/api/users', { email: `qa-lock-${ts}@example.test`, name: 'Lock Me', role: 'VIEWER' })
const lockEmail = `qa-lock-${ts}@example.test`
let last
for (let i = 0; i < 6; i++) last = await client(lockEmail, 'nope-nope-1234')
const users = (await admin.get('/api/users?q=qa-lock')).json?.users ?? []
const lockUser = users.find((u) => u.email === lockEmail)
check('AUTH-06', 'account locks after repeated failures', lockUser?.status === 'LOCKED', JSON.stringify(lockUser))
const un = await admin.post(`/api/users/${lockUser?.id}/actions`, { action: 'unlock' })
check('AUTH-07', 'admin can unlock account', un.status === 200, un.text)

// ── RBAC on write APIs ──────────────────────────────────
const cases = [
  ['POST', '/api/contacts', { email: `rbac-${ts}@example.test` }, { anon: 401, viewer: 403, manager: 201 }],
  ['POST', '/api/lists', { name: `rbac list ${ts}` }, { anon: 401, viewer: 403, manager: 201 }],
  ['POST', '/api/users', { email: `qa-rb-${ts}@example.test`, name: 'x', role: 'VIEWER' }, { anon: 401, viewer: 403, manager: 403 }],
  ['PUT', '/api/settings', {}, { anon: 401, viewer: 403, manager: 403 }],
  ['POST', '/api/templates', { name: 'x' }, { anon: 401, viewer: 403, manager: 400 }],
  ['POST', '/api/campaigns', {}, { anon: 401, viewer: 403, manager: 400 }],
  ['POST', '/api/events', {}, { anon: 401, viewer: 403, manager: 400 }],
  ['POST', '/api/sequences', {}, { anon: 401, viewer: 403, manager: 400 }],
  ['POST', '/api/suppressions', {}, { anon: 401, viewer: 403, manager: 400 }],
]
for (const [m, p, b, exp] of cases) {
  for (const [who, c] of [['anon', anon], ['viewer', viewer], ['manager', mgr]]) {
    const r = await c.call ? null : null
    const res = await (m === 'PUT' ? c.put(p, b) : c.post(p, b))
    check(`RBAC-${m}${p}`.replace(/\/api/, '') + `-${who}`, `${who} ${m} ${p} -> ${exp[who]}`, res.status === exp[who], `${res.status} ${res.text.slice(0,100)}`)
  }
}

// ── USERS ───────────────────────────────────────────────
const dupe = await admin.post('/api/users', { email: 'qa-viewer@example.test', name: 'Dupe', role: 'VIEWER' })
check('USR-01', 'duplicate email rejected (409)', dupe.status === 409, `${dupe.status} ${dupe.text}`)
const badEmail = await admin.post('/api/users', { email: 'nope', name: 'X', role: 'VIEWER' })
check('USR-02', 'invalid email rejected (400)', badEmail.status === 400, badEmail.status)
const badRole = await admin.post('/api/users', { email: `q${ts}@example.test`, name: 'X', role: 'ROOT' })
check('USR-03', 'invalid role rejected (400)', badRole.status === 400, badRole.status)
const noName = await admin.post('/api/users', { email: `q${ts}@example.test`, name: '  ', role: 'VIEWER' })
check('USR-04', 'blank name rejected (400)', noName.status === 400, noName.status)
const me = (await admin.get('/api/users?q=qa-admin')).json.users.find((u) => u.email === 'qa-admin@example.test')
const selfDeact = await admin.post(`/api/users/${me.id}/actions`, { action: 'deactivate' })
check('USR-05', 'admin cannot deactivate themselves', selfDeact.status >= 400, `${selfDeact.status} ${selfDeact.text}`)
const selfDemote = await admin.patch(`/api/users/${me.id}`, { name: 'QA ADMIN', role: 'VIEWER' })
check('USR-06', 'admin cannot demote themselves', selfDemote.status >= 400, `${selfDemote.status} ${selfDemote.text}`)
const selfDel = await admin.del(`/api/users/${me.id}`)
check('USR-07', 'admin cannot delete themselves', selfDel.status >= 400, `${selfDel.status} ${selfDel.text}`)
const xss = await admin.post('/api/users', { email: `qa-xss-${ts}@example.test`, name: '<script>alert(1)</script>', role: 'VIEWER' })
check('USR-08', 'name with HTML accepted/stored literally', xss.status === 201, xss.status)
const nameLong = await admin.post('/api/users', { email: `qa-long-${ts}@example.test`, name: 'x'.repeat(101), role: 'VIEWER' })
check('USR-09', 'name over 100 chars rejected', nameLong.status === 400, nameLong.status)
const gone = await admin.get('/api/users?q=qa-xss')
const xu = gone.json.users.find((u) => u.email === `qa-xss-${ts}@example.test`)
const deact = await admin.post(`/api/users/${xu.id}/actions`, { action: 'deactivate' })
check('USR-10', 'deactivate user', deact.status === 200, deact.text)
const inactiveLogin = await client(`qa-xss-${ts}@example.test`, 'whatever-123')
check('USR-11', 'deactivated user cannot log in', inactiveLogin.loginStatus !== 200 || !(await inactiveLogin.get('/api/auth/session')).json?.user, inactiveLogin.loginStatus)
const del = await admin.del(`/api/users/${xu.id}`)
check('USR-12', 'delete user', del.status === 200 || del.status === 204, `${del.status} ${del.text}`)
const nf = await admin.patch('/api/users/doesnotexist', { name: 'x', role: 'VIEWER' })
check('USR-13', 'patch missing user -> 404', nf.status === 404, nf.status)

// ── CONTACTS ────────────────────────────────────────────
const c1 = await mgr.post('/api/contacts', { email: `c1-${ts}@example.test`, name: 'Alice', organisation: 'Acme', city: 'Mumbai', state: 'MH', type: 'School' })
check('CON-01', 'create contact', c1.status === 201, c1.text)
const cid = c1.json?.contact?.id
const dup = await mgr.post('/api/contacts', { email: `C1-${ts}@Example.test` })
check('CON-02', 'duplicate email (case-different) rejected', dup.status === 409, `${dup.status} ${dup.text}`)
const none = await mgr.post('/api/contacts', {})
check('CON-03', 'empty contact rejected', none.status === 400, none.status)
const bademail = await mgr.post('/api/contacts', { email: 'bad@' })
check('CON-04', 'invalid email rejected', bademail.status === 400, bademail.status)
const noEmail = await mgr.post('/api/contacts', { name: 'No Email Co', organisation: `NoMail${ts}` })
check('CON-05', 'contact without email accepted (name/org only)', noEmail.status === 201, noEmail.text)
const noEmail2 = await mgr.post('/api/contacts', { name: 'No Email Co', organisation: `NoMail${ts}` })
check('CON-06', 'identical email-less contact handled (dedupe/identityKey)', [201, 409].includes(noEmail2.status), `${noEmail2.status} ${noEmail2.text.slice(0,120)}`)
const upd = await mgr.patch(`/api/contacts/${cid}`, { email: `c1-${ts}@example.test`, name: 'Alice B', city: 'Pune' })
check('CON-07', 'update contact', upd.status === 200 && upd.json?.contact?.city === 'Pune', upd.text)
const q = await viewer.get(`/api/contacts?q=Alice`)
check('CON-08', 'search by name', q.json?.contacts?.some((c) => c.id === cid), q.text.slice(0, 200))
const f = await viewer.get(`/api/contacts?city=Pune`)
check('CON-09', 'filter by state+city', f.json?.total >= 1, f.text.slice(0, 200))
const pg = await viewer.get('/api/contacts?page=-5&q=' + 'x'.repeat(500))
check('CON-10', 'bad page / over-long q does not 500', pg.status === 200, pg.status)
const sqli = await viewer.get(`/api/contacts?q=${encodeURIComponent("' OR 1=1 --")}`)
check('CON-11', 'SQL-ish search string is harmless', sqli.status === 200 && sqli.json.total === 0, sqli.text.slice(0, 120))
const exp = await viewer.get('/api/contacts/export')
check('CON-12', 'export returns CSV with header', exp.status === 200 && /email/i.test(exp.text.split('\n')[0]), exp.text.slice(0, 150))
const inj = await mgr.post('/api/contacts', { email: `inj-${ts}@example.test`, name: '=HYPERLINK("http://evil","x")' })
const exp2 = await viewer.get('/api/contacts/export')
const line = exp2.text.split('\n').find((l) => l.includes(`inj-${ts}`)) ?? ''
check('CON-13', 'CSV export neutralises formula injection (=, +, -, @)', inj.status === 201 && !/(^|,)"?=HYPERLINK/.test(line), line)
const cf = await mgr.post('/api/contacts', { email: `cf-${ts}@example.test`, customFields: { Grade: '10' } })
check('CON-14', 'custom fields stored', cf.json?.contact?.customFields?.Grade === '10', cf.text.slice(0, 200))
const longName = await mgr.post('/api/contacts', { email: `ln-${ts}@example.test`, name: 'n'.repeat(191) })
check('CON-15', 'name > 190 chars rejected', longName.status === 400, longName.status)
const uni = await mgr.post('/api/contacts', { email: `uni-${ts}@example.test`, name: 'अलीशा 😀 Zoë' })
check('CON-16', 'unicode/emoji name stored intact', uni.json?.contact?.name === 'अलीशा 😀 Zoë', uni.text.slice(0, 200))
const nfc = await mgr.patch('/api/contacts/nope', { email: 'x@example.test' })
check('CON-17', 'update missing contact -> 404', nfc.status === 404, nfc.status)
const dl = await mgr.del(`/api/contacts/${uni.json?.contact?.id}`)
check('CON-18', 'delete contact', dl.status === 200 || dl.status === 204, `${dl.status} ${dl.text}`)

// ── LISTS ───────────────────────────────────────────────
const l1 = await mgr.post('/api/lists', { name: `List ${ts}`, description: 'desc' })
check('LST-01', 'create list', l1.status === 201, l1.text)
const lid = l1.json?.list?.id
const ldup = await mgr.post('/api/lists', { name: `List ${ts}` })
check('LST-02', 'duplicate list name handled (409 or allowed)', [201, 409].includes(ldup.status), ldup.status)
const lblank = await mgr.post('/api/lists', { name: '   ' })
check('LST-03', 'blank list name rejected', lblank.status === 400, lblank.status)
const add = await mgr.post(`/api/lists/${lid}/members`, { contactIds: [cid] })
check('LST-04', 'add member by id', add.status === 200 || add.status === 201, add.text)
const add2 = await mgr.post(`/api/lists/${lid}/members`, { contactIds: [cid] })
check('LST-05', 'adding same member twice is idempotent', add2.status < 400, add2.text)
const addf = await mgr.post(`/api/lists/${lid}/members`, { filter: { state: 'MH' } })
check('LST-06', 'add all matching filter', addf.status < 400, addf.text)
const addbad = await mgr.post(`/api/lists/${lid}/members`, { contactIds: ['nonexistent'] })
check('LST-07', 'adding nonexistent contact id does not 500', addbad.status < 500, `${addbad.status} ${addbad.text}`)
const ldup2 = await mgr.post(`/api/lists/${lid}/duplicate`, {})
check('LST-08', 'duplicate list', ldup2.status < 400, ldup2.text)
const rm = await mgr.del(`/api/lists/${lid}/members`, { contactIds: [cid] })
check('LST-09', 'remove member', rm.status < 400, rm.text)
const lren = await mgr.patch(`/api/lists/${lid}`, { name: `Renamed ${ts}`, description: '' })
check('LST-10', 'rename list', lren.status === 200, lren.text)
const ld = await viewer.del(`/api/lists/${lid}`)
check('LST-11', 'viewer cannot delete list', ld.status === 403, ld.status)

// ── SUPPRESSION ─────────────────────────────────────────
const s1 = await mgr.post('/api/suppressions', { emails: `sup-${ts}@example.test`, reason: 'MANUAL' })
check('SUP-01', 'add suppression', s1.status === 201 || s1.status === 200, s1.text)
const s2 = await mgr.post('/api/suppressions', { emails: `SUP-${ts}@example.test`, reason: 'MANUAL' })
check('SUP-02', 'duplicate suppression idempotent/409', [200, 201, 409].includes(s2.status), s2.status)
const s3 = await mgr.post('/api/suppressions', { emails: 'bad', reason: 'MANUAL' })
check('SUP-03', 'invalid email rejected', s3.status === 400, s3.status)
const s4 = await mgr.post('/api/suppressions', { emails: `s4-${ts}@example.test`, reason: 'WHATEVER' })
check('SUP-04', 'invalid reason rejected', s4.status === 400, s4.status)
const sl = await viewer.get('/api/suppressions?q=sup-')
check('SUP-05', 'list/search suppression', sl.status === 200 && JSON.stringify(sl.json).includes(`sup-${ts}`), sl.text.slice(0, 200))
const sid = (sl.json?.rows ?? [])[0]?.id
const sd = await mgr.del(`/api/suppressions/${sid}`)
check('SUP-06', 'remove suppression', sd.status < 400, `${sd.status} ${sd.text}`)

report('results-suite1.json')

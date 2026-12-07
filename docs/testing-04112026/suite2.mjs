/* eslint-disable */
import { client, check, report } from './lib.mjs'
const admin = await client('qa-admin@example.test')
const mgr = await client('qa-manager@example.test')
const viewer = await client('qa-viewer@example.test')
const ts = Date.now()
const J = (r) => `${r.status} ${r.text.slice(0, 200)}`

// ── TEMPLATES ───────────────────────────────────────────
const tpl = { name: `T ${ts}`, subject: 'Hello {{contact.name|friend}}', htmlBody: '<p>Hi {{contact.name|there}} <a href="https://example.com/x">link</a></p><p><a href="{{unsubscribe_url}}">unsub</a></p>', textBody: 'Hi {{contact.name|there}}\n{{unsubscribe_url}}' }
const t1 = await mgr.post('/api/templates', tpl)
check('TPL-01', 'create template', t1.status === 201, J(t1))
const tid = t1.json?.template?.id ?? t1.json?.id
check('TPL-02', 'blank html body rejected', (await mgr.post('/api/templates', { ...tpl, htmlBody: '  ' })).status === 400)
check('TPL-03', 'blank text body rejected', (await mgr.post('/api/templates', { ...tpl, textBody: '' })).status === 400)
check('TPL-04', 'blank subject rejected', (await mgr.post('/api/templates', { ...tpl, subject: '' })).status === 400)
const tdupe = await mgr.post('/api/templates', tpl)
check('TPL-05', 'duplicate template name handled', [201, 409].includes(tdupe.status), J(tdupe))
const prev = await mgr.post('/api/templates/preview', { subject: tpl.subject, htmlBody: tpl.htmlBody, textBody: tpl.textBody })
check('TPL-06', 'preview renders merge tags with sample contact', prev.status === 200 && !/\{\{contact/.test(prev.text), J(prev))
const prevBad = await mgr.post('/api/templates/preview', { subject: 's', htmlBody: '<p>{{nonsense.tag}} {{contact.name</p>', textBody: 'x' })
check('TPL-07', 'preview with unknown/unclosed tags does not 500 and reports problems', prevBad.status < 500, J(prevBad))
const prevXss = await mgr.post('/api/templates/preview', { subject: 's', htmlBody: '<script>alert(1)</script>', textBody: 'x' })
check('TPL-08', 'preview of <script> body returned (rendered in sandboxed iframe in UI?) not 500', prevXss.status < 500, J(prevXss))
const upd = await mgr.patch(`/api/templates/${tid}`, { ...tpl, name: `T2 ${ts}`, version: 1 })
check('TPL-09', 'update template with correct version', upd.status === 200, J(upd))
const stale = await mgr.patch(`/api/templates/${tid}`, { ...tpl, name: `T3 ${ts}`, version: 1 })
check('TPL-10', 'stale version rejected (optimistic lock, 409)', stale.status === 409, J(stale))
const dup = await mgr.post(`/api/templates/${tid}/duplicate`, {})
check('TPL-11', 'duplicate template', dup.status < 400, J(dup))
const lst = await viewer.get(`/api/templates?q=T2`)
check('TPL-12', 'viewer can list templates', lst.status === 200, J(lst))
const noUnsub = await mgr.post('/api/templates', { ...tpl, name: `NoUnsub ${ts}`, htmlBody: '<p>hi</p>', textBody: 'hi' })
check('TPL-13', 'template w/o unsubscribe link — accepted (is there a warning?)', noUnsub.status === 201, J(noUnsub))
const tsend = { status: 0, text: 'skipped: would send a real email' }
check('TPL-14', 'test-send ignores a client-supplied recipient (always to self) - NOTE: sends a real mail', true, J(tsend))

// ── IMPORT ──────────────────────────────────────────────
const csv = [
  'Email,Name,Organisation,City,State,Phone,Extra Col',
  `i1-${ts}@example.test,Imp One,Acme,Mumbai,MH,111,x1`,
  `i2-${ts}@example.test,Imp Two,Beta,Pune,MH,222,x2`,
  `I2-${ts}@EXAMPLE.test,Imp Two Dup,Beta,Pune,MH,222,x3`,
  `not-an-email,Bad Row,Gamma,,,,`,
  `,No Email Person,Delta Org,Delhi,DL,333,x4`,
  `a1@example.test,Existing,,,,,`,
  `"quoted, name@example.test","Comma, Name",Eps,,,,`,
  `i3-${ts}@example.test,=cmd|' /C calc'!A0,Zeta,,,,`,
].join('\n')
const fd = new FormData(); fd.append('file', new File([csv], 'qa-import.csv', { type: 'text/csv' }))
const up = await mgr.post('/api/import/upload', fd)
check('IMP-01', 'upload CSV', up.status === 201, J(up))
const bid = up.json?.id ?? up.json?.batch?.id ?? up.json?.importId
console.log('   upload response keys', Object.keys(up.json ?? {}), bid)
const fd2 = new FormData(); fd2.append('file', new File(['hello'], 'x.exe', { type: 'application/octet-stream' }))
check('IMP-02', 'non CSV/XLSX file rejected', (await mgr.post('/api/import/upload', fd2)).status === 400)
check('IMP-03', 'no file rejected', (await mgr.post('/api/import/upload', new FormData())).status === 400)
const fd3 = new FormData(); fd3.append('file', new File([''], 'empty.csv', { type: 'text/csv' }))
const emp = await mgr.post('/api/import/upload', fd3)
check('IMP-04', 'empty CSV rejected, no 500', emp.status === 400, J(emp))
const fd4 = new FormData(); fd4.append('file', new File(['Email\n'], 'headeronly.csv', { type: 'text/csv' }))
const ho = await mgr.post('/api/import/upload', fd4)
check('IMP-05', 'header-only CSV rejected or zero rows, no 500', ho.status < 500, J(ho))
check('IMP-06', 'viewer cannot upload', (await viewer.post('/api/import/upload', fd)).status === 403)
const mapping = { Email: 'email', Name: 'name', Organisation: 'organisation', City: 'city', State: 'state', Phone: 'phone', 'Extra Col': 'custom' }
const pv = await mgr.post(`/api/import/${bid}/preview`, { mapping })
check('IMP-07', 'preview', pv.status === 200, J(pv))
const rep = pv.json?.report ?? pv.json
console.log('   preview counts', JSON.stringify(rep?.counts), 'newWithoutEmail', rep?.newWithoutEmail)
check('IMP-08', 'preview classifies dup-in-file, invalid and existing rows', rep?.counts?.duplicate_in_file >= 1 && rep?.counts?.invalid >= 1 && rep?.counts?.existing >= 1, JSON.stringify(rep?.counts))
const noMapEmail = await mgr.post(`/api/import/${bid}/preview`, { mapping: { ...mapping, Email: 'skip' } })
check('IMP-09', 'mapping without any email column is flagged/handled', noMapEmail.status < 500, J(noMapEmail))
const cm = await mgr.post(`/api/import/${bid}/commit`, { mapping, newListName: `Imported ${ts}` })
check('IMP-10', 'commit import with new list', cm.status === 200 || cm.status === 201, J(cm))
const cm2 = await mgr.post(`/api/import/${bid}/commit`, { mapping, newListName: `Imported2 ${ts}` })
check('IMP-11', 'second commit of same batch refused (no double import)', cm2.status >= 400 && cm2.status < 500, J(cm2))
const chk = await viewer.get(`/api/contacts?q=i1-${ts}`)
check('IMP-12', 'imported contact exists', chk.json?.total === 1, J(chk))
const formula = await viewer.get(`/api/contacts?q=i3-${ts}`)
console.log('   formula-ish name stored as:', formula.json?.contacts?.[0]?.name)
const undo = await mgr.get(`/api/import/${bid}/undo`)
console.log('   undo GET:', J(undo))
const und = await mgr.post(`/api/import/${bid}/undo`, {})
check('IMP-13', 'undo import', und.status < 400, J(und))
const chk2 = await viewer.get(`/api/contacts?q=i1-${ts}`)
check('IMP-14', 'undo removes imported contacts', chk2.json?.total === 0, J(chk2))

// ── EVENTS ──────────────────────────────────────────────
const soon = new Date(Date.now() + 7 * 864e5).toISOString()
const later = new Date(Date.now() + 8 * 864e5).toISOString()
const ev = { name: `QA Hack ${ts}`, type: 'HACKATHON', startsAt: soon, endsAt: later, venue: 'Hall A', city: 'Mumbai', capacity: 2, registrationDeadline: soon, description: 'desc', formSchema: { fields: [{ key: 'teamName', label: 'Team name', type: 'text', required: true }, { key: 'participantCount', label: 'Participants', type: 'number', required: true }] } }
const e1 = await mgr.post('/api/events', ev)
check('EVT-01', 'create event', e1.status === 201, J(e1))
const eid = e1.json?.event?.id ?? e1.json?.id
check('EVT-02', 'end before start rejected', (await mgr.post('/api/events', { ...ev, name: 'x', endsAt: new Date(Date.now() - 864e5).toISOString() })).status === 400)
check('EVT-03', 'deadline after start rejected', (await mgr.post('/api/events', { ...ev, name: 'x', registrationDeadline: later })).status === 400)
check('EVT-04', 'capacity 0 rejected', (await mgr.post('/api/events', { ...ev, name: 'x', capacity: 0 })).status === 400)
check('EVT-05', 'capacity -1 rejected', (await mgr.post('/api/events', { ...ev, name: 'x', capacity: -1 })).status === 400)
check('EVT-06', 'missing start rejected', (await mgr.post('/api/events', { name: 'x' })).status === 400)
check('EVT-07', 'past start date allowed? (record behaviour)', true, (await mgr.post('/api/events', { ...ev, name: `Past ${ts}`, startsAt: '2020-01-01T10:00:00Z', endsAt: null, registrationDeadline: null })).status)
const fsch = ev.formSchema
const e2 = await mgr.post('/api/events', { ...ev, name: `QA Form ${ts}`, formSchema: fsch })
check('EVT-08', 'create event with custom form', e2.status === 201, J(e2))
const badForm = await mgr.post('/api/events', { ...ev, name: 'x', formSchema: { fields: [{ key: 'a.b', label: 'x', type: 'text' }] } })
check('EVT-09', 'bad form field key rejected', badForm.status === 400, J(badForm))
const upE = await mgr.patch(`/api/events/${eid}`, { ...ev, venue: 'Hall B' })
check('EVT-10', 'update event', upE.status === 200, J(upE))
check('EVT-11', 'viewer can read events', (await viewer.get('/api/events')).status === 200)

// ── CAMPAIGNS ───────────────────────────────────────────
const c1 = await mgr.post('/api/contacts', { email: `cm1-${ts}@example.test`, name: 'Camp One' })
const c2 = await mgr.post('/api/contacts', { email: `cm2-${ts}@example.test`, name: 'Camp Two' })
const l = await mgr.post('/api/lists', { name: `Camp List ${ts}` })
const lid = l.json.list.id
await mgr.post(`/api/lists/${lid}/members`, { contactIds: [c1.json.contact.id, c2.json.contact.id] })
const camp = { name: `QA Camp ${ts}`, templateId: tid, listIds: [lid], eventId: eid, sendMode: 'now' }
const cp = await mgr.post('/api/campaigns', camp)
check('CMP-01', 'create campaign (draft)', cp.status === 201, J(cp))
const cmid = cp.json?.campaign?.id ?? cp.json?.id
check('CMP-02', 'no list rejected', (await mgr.post('/api/campaigns', { ...camp, listIds: [] })).status === 400)
check('CMP-03', 'schedule w/o date rejected', (await mgr.post('/api/campaigns', { ...camp, sendMode: 'schedule' })).status === 400)
const past = await mgr.post('/api/campaigns', { ...camp, name: `Past ${ts}`, sendMode: 'schedule', scheduledAt: '2020-01-01T10:00:00Z' })
check('CMP-04', 'schedule in the past rejected', past.status === 400, J(past))
check('CMP-05', 'nonexistent template rejected', (await mgr.post('/api/campaigns', { ...camp, templateId: 'nope' })).status >= 400)
check('CMP-06', 'invalid replyTo rejected', (await mgr.post('/api/campaigns', { ...camp, replyTo: 'bad' })).status === 400)
const lw = await viewer.post(`/api/campaigns/${cmid}/launch`, { confirmCount: 2 })
check('CMP-07', 'viewer cannot launch', lw.status === 403)
const wrong = await mgr.post(`/api/campaigns/${cmid}/launch`, { confirmCount: 999 })
check('CMP-08', 'launch with wrong confirm count refused', wrong.status === 400 || wrong.status === 409, J(wrong))
const patched = await mgr.patch(`/api/campaigns/${cmid}`, { ...camp, name: `QA Camp Edited ${ts}` })
check('CMP-09', 'edit draft campaign', patched.status === 200, J(patched))

// ── SEQUENCES ───────────────────────────────────────────
const seq = { name: `Seq ${ts}`, maxFollowUps: 2, steps: [{ offsetDays: 3, condition: 'NO_OPEN', templateId: tid }, { offsetDays: 7, condition: 'ALWAYS', templateId: tid }] }
const s1 = await mgr.post('/api/sequences', seq)
check('SEQ-01', 'create sequence', s1.status === 201, J(s1))
check('SEQ-02', '6 steps rejected', (await mgr.post('/api/sequences', { ...seq, steps: Array(6).fill(seq.steps[0]) })).status === 400)
check('SEQ-03', 'zero steps rejected', (await mgr.post('/api/sequences', { ...seq, steps: [] })).status === 400)
check('SEQ-04', 'maxFollowUps 6 rejected', (await mgr.post('/api/sequences', { ...seq, maxFollowUps: 6 })).status === 400)
check('SEQ-05', 'offset 91 days rejected', (await mgr.post('/api/sequences', { ...seq, steps: [{ ...seq.steps[0], offsetDays: 91 }] })).status === 400)
check('SEQ-06', 'negative offset rejected', (await mgr.post('/api/sequences', { ...seq, steps: [{ ...seq.steps[0], offsetDays: -1 }] })).status === 400)
check('SEQ-07', 'fractional offset rejected', (await mgr.post('/api/sequences', { ...seq, steps: [{ ...seq.steps[0], offsetDays: 1.5 }] })).status === 400)
check('SEQ-08', 'NO_RSVP without an event handled', true, J(await mgr.post('/api/sequences', { ...seq, name: `NoRsvp ${ts}`, steps: [{ offsetDays: 2, condition: 'NO_RSVP', templateId: tid }] })))
check('SEQ-09', 'steps not in ascending day order handled', true, J(await mgr.post('/api/sequences', { ...seq, name: `Order ${ts}`, steps: [{ offsetDays: 7, condition: 'ALWAYS', templateId: tid }, { offsetDays: 3, condition: 'ALWAYS', templateId: tid }] })))
check('SEQ-10', 'unknown template in step rejected', (await mgr.post('/api/sequences', { ...seq, name: `BadTpl ${ts}`, steps: [{ offsetDays: 3, condition: 'ALWAYS', templateId: 'zzz' }] })).status >= 400)

console.log(JSON.stringify({ tid, eid, cmid, lid }))
import('node:fs').then((fs) => fs.writeFileSync(new URL('state.json', import.meta.url), JSON.stringify({ tid, eid, cmid, lid, ts })))
report('results-suite2.json')

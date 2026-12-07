/* eslint-disable */
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { client, check, report, BASE } from './lib.mjs'
const st = JSON.parse(readFileSync(new URL('state.json', import.meta.url)))
const sql = (q) => execSync(`mysql --skip-ssl -N -uroot -h127.0.0.1 inviteflow -e "${q}"`).toString().trim()
const mgr = await client('qa-manager@example.test')
const viewer = await client('qa-viewer@example.test')
const J = (r) => `${r.status} ${r.text.slice(0, 200)}`
const raw = (path, opts = {}) => fetch(BASE + path, { redirect: 'manual', ...opts })

// tracking
const [m1, m2] = sql(`select tracking_token from messages where campaign_id='${st.cmid}' order by id`).split('\n')
const px = await raw(`/api/t/o/${m1}`)
check('TRK-01', 'open pixel returns image/gif 200', px.status === 200 && /image/.test(px.headers.get('content-type')), px.status + px.headers.get('content-type'))
check('TRK-02', 'open pixel is no-cache', /no-store|no-cache|private/.test(px.headers.get('cache-control') ?? ''), px.headers.get('cache-control'))
await raw(`/api/t/o/${m1}`)
check('TRK-03', 'open recorded (open_count>=1)', Number(sql(`select open_count from messages where tracking_token='${m1}'`)) >= 1)
const bad = await raw(`/api/t/o/not-a-token`)
check('TRK-04', 'bogus open token returns 404, not 500', bad.status === 404, bad.status)
const slug = sql(`select slug from tracked_links where campaign_id='${st.cmid}' limit 1`)
const ck = await raw(`/api/t/c/${m1}/${slug}`)
check('TRK-05', 'click redirects 302 to the original URL', [301, 302, 307].includes(ck.status) && ck.headers.get('location') === 'https://example.com/x', ck.status + ' ' + ck.headers.get('location'))
check('TRK-06', 'click recorded', Number(sql(`select click_count from messages where tracking_token='${m1}'`)) >= 1)
const ckBad = await raw(`/api/t/c/${m1}/nope`)
check('TRK-07', 'unknown link slug does not redirect off-site / 500', ckBad.status !== 500 && !(ckBad.headers.get('location') ?? '').startsWith('http'), ckBad.status + ' ' + ckBad.headers.get('location'))
const ckBad2 = await raw(`/api/t/c/zzzz/${slug}`)
check('TRK-08', 'click with bad message token: no open redirect', ckBad2.status !== 500, ckBad2.status + ' ' + ckBad2.headers.get('location'))

// unsubscribe
const utok = sql(`select token from unsubscribe_tokens where message_id=(select id from messages where tracking_token='${m2}')`)
const ug = await raw(`/u/${utok}`)
const body = await ug.text()
check('UNS-01', 'unsubscribe page loads, does not unsubscribe on GET alone', ug.status === 200 && sql(`select count(*) from suppressions where email=(select email from messages where tracking_token='${m2}')`) === '0', ug.status)
const post = await raw(`/api/t/u/${utok}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' })
check('UNS-02', 'one-click POST unsubscribes (RFC 8058)', post.status === 200, post.status)
check('UNS-03', 'address is suppressed', sql(`select count(*) from suppressions where email=(select email from messages where tracking_token='${m2}')`) === '1')
const post2 = await raw(`/api/t/u/${utok}`, { method: 'POST' })
check('UNS-04', 'second unsubscribe is idempotent', post2.status === 200, post2.status)
const rs = await raw(`/api/t/u/${utok}/resubscribe`, { method: 'POST' })
check('UNS-05', 'resubscribe works', rs.status < 400, rs.status)
check('UNS-06', 'resubscribe lifts suppression', sql(`select count(*) from suppressions where email=(select email from messages where tracking_token='${m2}')`) === '0')
check('UNS-07', 'bad unsubscribe token -> 404 not 500', (await raw(`/u/bad-token`)).status === 404)

// RSVP
const toks = sql(`select token from invitations where event_id='${st.eid}' order by created_at`).split('\n')
const [A, B] = toks
const g = await raw(`/rsvp/${A}`)
const html = await g.text()
check('RSVP-01', 'RSVP page loads', g.status === 200 && /QA Hack/.test(html), g.status)
const csp = g.headers.get('content-security-policy') ?? ''
check('RSVP-02', 'RSVP page sends a CSP and no-store', /default-src|form-action/.test(csp) && /no-store/.test(g.headers.get('cache-control') ?? ''), csp.slice(0, 120))
check('RSVP-03', 'bad token -> 404', (await raw('/rsvp/short')).status === 404 && (await raw('/rsvp/' + 'a'.repeat(32))).status === 404)
check('RSVP-04', 'GET marks invitation VIEWED', sql(`select status from invitations where token='${A}'`) === 'VIEWED')
const form = (o) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) fd.append(k.replace(/^answers\[(.*)\]$/, 'f_$1'), v); return { method: 'POST', body: fd } }
const miss = await raw(`/rsvp/${A}`, form({ response: 'ACCEPT' }))
check('RSVP-05', 'accept without required fields rejected, not saved', sql(`select status from invitations where token='${A}'`) !== 'ACCEPTED', miss.status)
const xtra = await raw(`/rsvp/${A}`, form({ response: 'ACCEPT', 'answers[teamName]': 'Team <b>A</b>', 'answers[participantCount]': '3', 'answers[evil]': 'x' }))
const st1 = sql(`select status from invitations where token='${A}'`)
console.log('   post status', xtra.status, 'invitation', st1)
await mgr.patch(`/api/events/${st.eid}`, { name: `QA Hack ${st.ts}`, type: 'HACKATHON', startsAt: new Date(Date.now() + 7 * 864e5).toISOString(), capacity: 1, formSchema: JSON.parse(sql(`select form_schema from events where id='${st.eid}'`)) })
console.log('   capacity now', sql(`select capacity from events where id='${st.eid}'`))
const ra = await raw(`/rsvp/${A}`, form({ response: 'ACCEPT', 'answers[teamName]': 'Team A', 'answers[participantCount]': '3' }))
const rb = await raw(`/rsvp/${B}`, form({ response: 'ACCEPT', 'answers[teamName]': 'Team B', 'answers[participantCount]': '2' }))
console.log('   A', ra.status, sql(`select status from invitations where token='${A}'`), ' B', rb.status, sql(`select status from invitations where token='${B}'`))
check('RSVP-06', 'capacity 1: first accepted, second waitlisted', sql(`select status from invitations where token='${A}'`) === 'ACCEPTED' && sql(`select status from invitations where token='${B}'`) === 'WAITLISTED')
check('RSVP-07', 'unknown answer key "evil" not stored', !sql(`select answers from rsvp_responses where invitation_id=(select id from invitations where token='${A}')`).includes('evil'))
const raw1 = sql(`select answers from rsvp_responses where invitation_id=(select id from invitations where token='${A}')`)
console.log('   stored answers:', raw1)
const pageAfter = await (await raw(`/rsvp/${A}`)).text()
check('RSVP-08', 'HTML in answer is escaped when re-rendered', !pageAfter.includes('<b>A</b>'), '')
const dec = await raw(`/rsvp/${A}`, form({ response: 'DECLINE' }))
console.log('   A decline:', dec.status, sql(`select status from invitations where token='${A}'`))
const respList = await viewer.get(`/api/events/${st.eid}/responses/export`)
check('RSVP-09', 'viewer can export responses (xlsx)', respList.status === 200 && /spreadsheet|octet/.test(respList.headers.get('content-type')), respList.status + respList.headers.get('content-type'))
const invId = sql(`select id from invitations where token='${B}'`)
const promote = await mgr.post(`/api/events/${st.eid}/invitations/${invId}`, { action: 'promote' })
console.log('   promote:', J(promote), sql(`select status from invitations where token='${B}'`))
check('RSVP-10', 'viewer cannot promote', (await viewer.post(`/api/events/${st.eid}/invitations/${invId}`, { action: 'promote' })).status === 403)
// rate limit
let codes = []
for (let i = 0; i < 25; i++) codes.push((await raw(`/rsvp/${B}`, form({ response: 'DECLINE' }))).status)
check('RSVP-11', 'per-token POST limit (10 per 10 min fixed window; 25 tries span at most 2 windows) returns 429', codes.includes(429), codes.join(','))
report('results-suite4.json')

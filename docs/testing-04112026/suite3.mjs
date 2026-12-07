/* eslint-disable */
import { readFileSync } from 'node:fs'
import { client, check, report, BASE } from './lib.mjs'
const st = JSON.parse(readFileSync(new URL('state.json', import.meta.url)))
const env = Object.fromEntries(readFileSync('../../.env', 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]))
const mgr = await client('qa-manager@example.test')
const viewer = await client('qa-viewer@example.test')
const anon = await client(null)
const J = (r) => `${r.status} ${r.text.slice(0, 250)}`

const lw = await mgr.post(`/api/campaigns/${st.cmid}/launch`, { confirmCount: 2 })
check('CMP-10', 'launch in test mode with right confirm count', lw.status === 200, J(lw))
const lw2 = await mgr.post(`/api/campaigns/${st.cmid}/launch`, { confirmCount: 2 })
check('CMP-11', 'second launch refused', lw2.status >= 400 && lw2.status < 500, J(lw2))
const edit = await mgr.patch(`/api/campaigns/${st.cmid}`, { name: 'x', templateId: st.tid, listIds: [st.lid], sendMode: 'now' })
check('CMP-12', 'cannot edit a launched campaign', edit.status >= 400 && edit.status < 500, J(edit))
const del = await mgr.del(`/api/campaigns/${st.cmid}`)
check('CMP-13', 'cannot delete a launched campaign', del.status >= 400 && del.status < 500, J(del))
const disp = await anon.get('/api/cron/dispatch', { headers: { authorization: `Bearer ${env.CRON_SECRET}` } })
check('CMP-14', 'cron dispatch with secret runs', disp.status === 200, J(disp))
await new Promise((r) => setTimeout(r, 3000))
const prog = await viewer.get(`/api/campaigns/${st.cmid}/progress`)
console.log('   progress:', J(prog))
check('CMP-15', 'progress endpoint readable by viewer', prog.status === 200)
console.log('   dispatch again'); const d2 = await anon.get('/api/cron/dispatch', { headers: { authorization: `Bearer ${env.CRON_SECRET}` } }); console.log('   ', J(d2))
const act = await mgr.post(`/api/campaigns/${st.cmid}/actions`, { action: 'pause' })
console.log('   pause after send:', J(act))
report('results-suite3.json')

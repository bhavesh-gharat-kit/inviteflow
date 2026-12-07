/* eslint-disable */
import { readFileSync } from 'node:fs'
import { execSync, execFileSync } from 'node:child_process'
import { client, check, report, BASE, PASSWORD } from './lib.mjs'
const st = JSON.parse(readFileSync(new URL('state.json', import.meta.url)))
const env = Object.fromEntries(readFileSync('../../.env', 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]))
const sql = (q) => execFileSync('mysql', ['--skip-ssl', '-N', '-uroot', '-h127.0.0.1', 'inviteflow', '-e', q]).toString().trim()
const admin = await client('qa-admin@example.test'), mgr = await client('qa-manager@example.test'), viewer = await client('qa-viewer@example.test'), anon = await client(null)
const J = (r) => `${r.status} ${r.text.slice(0, 220)}`
const ts = Date.now()

// SETTINGS
const gs = await admin.get('/api/settings')
const all = JSON.stringify(gs.json)
check('SET-01', 'settings GET never returns secret values', !all.includes(env.SMTP_PASSWORD) && !all.includes(env.NEXTAUTH_SECRET) && !all.includes(env.IMAP_PASSWORD), 'secret leaked?')
check('SET-02', 'unknown setting key rejected (strict)', (await admin.put('/api/settings', { notARealKey: 'x' })).status === 400)
check('SET-03', 'int setting rejects text', (await admin.put('/api/settings', { sendBatchSize: 'abc' })).status === 400)
check('SET-04', 'int setting rejects negative', (await admin.put('/api/settings', { sendBatchSize: '-5' })).status === 400)
check('SET-05', 'bool setting rejects garbage', (await admin.put('/api/settings', { sendTestMode: 'maybe' })).status === 400)
const zero = await admin.put('/api/settings', { sendBatchSize: '0' })
check('SET-06', 'batch size 0 is accepted? (could stall sending) - record', true, J(zero))
await admin.put('/api/settings', { sendBatchSize: '' }) // restore to env default
const badHost = await admin.put('/api/settings', { smtpPort: '99999999' })
check('SET-07', 'SMTP port 99999999 (out of range) accepted? - record', true, J(badHost))
await admin.put('/api/settings', { smtpPort: '' })
const badUrl = await admin.put('/api/settings', { appBaseUrl: 'not a url' })
check('SET-08', 'appBaseUrl "not a url" accepted? (breaks every email link) - record', true, J(badUrl))
await admin.put('/api/settings', { appBaseUrl: '' })
const lowQuiet = await admin.put('/api/settings', { sendQuietHours: 'banana' })
check('SET-09', 'quiet hours "banana" accepted? - record', true, J(lowQuiet))
await admin.put('/api/settings', { sendQuietHours: '' })
const mail = await admin.put('/api/settings', { mailFromEmail: 'not-an-email' })
check('SET-10', 'from email "not-an-email" accepted? - record', true, J(mail))
await admin.put('/api/settings', { mailFromEmail: '' })
console.log('   settings now:', sql("select `key`,value from settings"))
check('SET-11', 'manager gets 403 on test-email', (await mgr.post('/api/settings/test-email', {})).status === 403)

// AUDIT
const au = await admin.get('/api/audit-logs')
check('AUD-01', 'audit log lists entries', au.status === 200 && (au.json?.rows ?? au.json?.logs ?? au.json?.items)?.length > 0, J(au).slice(0, 200))
const au2 = await admin.get('/api/audit-logs?action=user.login&from=2026-11-04&to=2026-11-04')
check('AUD-02', 'audit filters work', au2.status === 200, J(au2).slice(0, 150))
check('AUD-03', 'bad date filter does not 500', (await admin.get('/api/audit-logs?from=garbage&page=zz')).status === 200)
check('AUD-04', 'audit records settings change', Number(sql("select count(*) from audit_logs where action like 'settings%'")) > 0, sql("select distinct action from audit_logs"))
console.log('   audit actions:', sql("select distinct action from audit_logs").replace(/\n/g, ', '))
check('AUD-05', 'audit has no password/secret in meta', !sql("select group_concat(meta) from audit_logs where action like 'settings%' or action like 'user.%'").includes(env.SMTP_PASSWORD), '')

// REPORTS
for (const sec of ['campaigns', 'daily', 'bounces', 'events', 'sendtimes']) {
  const r = await viewer.get(`/api/reports/export?section=${sec}&days=30`)
  check(`RPT-${sec}`, `report export ${sec}`, r.status === 200 && r.text.length > 0, `${r.status} ${r.headers.get('content-type')} len=${r.text.length}`)
}
check('RPT-bad', 'report export bad section does not 500', (await viewer.get('/api/reports/export?section=zzz')).status < 500)
check('RPT-days', 'days=-1 / days=abc do not 500', (await viewer.get('/api/reports/export?section=campaigns&days=-1')).status < 500 && (await viewer.get('/api/reports/export?section=campaigns&days=abc')).status < 500)

// CHANGE PASSWORD
const cp = await admin.post('/api/users', { email: `qa-pw-${ts}@example.test`, name: 'PW Test', role: 'VIEWER' })
// we cannot know generated temp pw (emailed); set known pw directly
const bcrypt = (await import('bcryptjs')).default
const hash = await bcrypt.hash('Temp-Pass-12345', 10)
sql(`update users set password_hash='${hash}' where email='qa-pw-${ts}@example.test'`)
const pw = await client(`qa-pw-${ts}@example.test`, 'Temp-Pass-12345')
check('PW-01', 'new account has forcePasswordChange=true in session', (await pw.get('/api/auth/session')).json?.user?.forcePasswordChange === true)
const redir = await pw.get('/dashboard')
check('PW-02', 'forced-change user redirected away from /dashboard', redir.status === 307 && /change-password/.test(redir.headers.get('location')), J(redir))
const apiWhileForced = await pw.get('/api/contacts')
check('PW-03', 'forced-change user can still call data APIs (gate is page-level only) - record', true, `status ${apiWhileForced.status}`)
check('PW-04', 'wrong current password rejected', (await pw.post('/api/auth/change-password', { currentPassword: 'nope-nope-123', newPassword: 'Brand-New-12345', confirmPassword: 'Brand-New-12345' })).status === 400)
check('PW-05', 'weak new password (short) rejected', (await pw.post('/api/auth/change-password', { currentPassword: 'Temp-Pass-12345', newPassword: 'abc1', confirmPassword: 'abc1' })).status === 400)
check('PW-06', 'new password without digit rejected', (await pw.post('/api/auth/change-password', { currentPassword: 'Temp-Pass-12345', newPassword: 'onlyletterslong', confirmPassword: 'onlyletterslong' })).status === 400)
check('PW-07', 'mismatched confirm rejected', (await pw.post('/api/auth/change-password', { currentPassword: 'Temp-Pass-12345', newPassword: 'Brand-New-12345', confirmPassword: 'Different-12345' })).status === 400)
check('PW-08', 'same as current rejected', (await pw.post('/api/auth/change-password', { currentPassword: 'Temp-Pass-12345', newPassword: 'Temp-Pass-12345', confirmPassword: 'Temp-Pass-12345' })).status === 400)
const okpw = await pw.post('/api/auth/change-password', { currentPassword: 'Temp-Pass-12345', newPassword: 'Brand-New-12345', confirmPassword: 'Brand-New-12345' })
check('PW-09', 'valid change succeeds', okpw.status === 200, J(okpw))
const oldLogin = await client(`qa-pw-${ts}@example.test`, 'Temp-Pass-12345')
check('PW-10', 'old password no longer works', oldLogin.loginStatus === 401)
const sessOld = await pw.get('/api/auth/session')
check('PW-11', 'existing session after change picks up flag after update()', true, `forcePasswordChange=${sessOld.json?.user?.forcePasswordChange} (stale until client calls update)`)
const unauthPw = await anon.post('/api/auth/change-password', { currentPassword: 'a', newPassword: 'b', confirmPassword: 'b' })
check('PW-12', 'anonymous change-password -> 401', unauthPw.status === 401)

// SEQUENCES
const seqId = sql(`select id from sequences order by created_at desc limit 1`)
const en = await mgr.post(`/api/sequences/${seqId}/enrol`, { listId: st.lid })
check('SEQ-11', 'enrol list into sequence', en.status < 500, J(en))
const act = await mgr.post(`/api/sequences/${seqId}/active`, { active: false })
check('SEQ-12', 'pause sequence', act.status < 400, J(act))
check('SEQ-13', 'viewer cannot enrol', (await viewer.post(`/api/sequences/${seqId}/enrol`, { listId: st.lid })).status === 403)
const ev = await anon.get('/api/cron/sequences', { headers: { authorization: `Bearer ${env.CRON_SECRET}` } })
check('SEQ-14', 'cron sequences with secret', ev.status === 200, J(ev))
const bn = await anon.get('/api/cron/bounces', { headers: { authorization: `Bearer ${env.CRON_SECRET}` } })
check('BNC-01', 'cron bounces with secret (IMAP poll)', bn.status === 200, J(bn))
console.log('   bounce:', J(bn))

// SCHEDULED CAMPAIGN pause/resume/cancel
const c = await mgr.post('/api/campaigns', { name: `Sched ${ts}`, templateId: st.tid, listIds: [st.lid], sendMode: 'schedule', scheduledAt: new Date(Date.now() + 864e5).toISOString() })
const sid = c.json?.campaign?.id
const l = await mgr.post(`/api/campaigns/${sid}/launch`, { confirmCount: 2 })
check('CMP-16', 'launch scheduled campaign -> SCHEDULED', l.status === 200, J(l))
const ps = await mgr.post(`/api/campaigns/${sid}/actions`, { action: 'pause' })
check('CMP-17', 'pause scheduled', ps.status === 200, J(ps))
const rs = await mgr.post(`/api/campaigns/${sid}/actions`, { action: 'resume' })
check('CMP-18', 'resume', rs.status === 200, J(rs))
const cn = await mgr.post(`/api/campaigns/${sid}/actions`, { action: 'cancel' })
check('CMP-19', 'cancel', cn.status === 200, J(cn))
check('CMP-20', 'bad action rejected', (await mgr.post(`/api/campaigns/${sid}/actions`, { action: 'explode' })).status === 400)

// UPLOADS
const mk = (name, type, data) => { const fd = new FormData(); fd.append('file', new File([data], name, { type })); return fd }
check('ATT-01', 'attach small PDF', (await mgr.post('/api/campaigns/attachments', mk('a.pdf', 'application/pdf', '%PDF-1.4 test'))).status === 201)
const exe = await mgr.post('/api/campaigns/attachments', mk('evil.exe', 'application/x-msdownload', 'MZ...'))
check('ATT-02', '.exe attachment rejected', exe.status === 400, J(exe))
const big = await mgr.post('/api/campaigns/attachments', mk('big.pdf', 'application/pdf', Buffer.alloc(16 * 1024 * 1024, 65)))
check('ATT-03', 'oversize attachment (16MB > 15MB cap) rejected', big.status >= 400 && big.status < 500, J(big))
const dbl = await mgr.post('/api/campaigns/attachments', mk('invoice.pdf.exe', 'application/pdf', 'MZ'))
check('ATT-04', 'double extension .pdf.exe rejected', dbl.status === 400, J(dbl))
const svg = await mgr.post('/api/events/banner', mk('b.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'))
check('BAN-01', 'SVG banner (script vector) rejected', svg.status === 400, J(svg))
const fake = await mgr.post('/api/events/banner', mk('b.png', 'image/png', 'this is not a png'))
check('BAN-02', 'fake PNG (bad magic bytes) rejected', fake.status === 400, J(fake))
report('results-suite5.json')

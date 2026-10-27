// scripts/qa/smtp-sink.mjs — a local SMTP catch-all, for testing sends without
// touching a real mail host.
//
// Plain TCP; advertises AUTH and accepts any credentials, so the app can simply
// be pointed here from Settings. It appends ONE JSON LINE PER ACCEPTED RECIPIENT
// to its log, which is the point: it lets an acceptance test count what actually
// reached a mail server, independently of what the application's own database
// claims. Every number in docs/PLAN.md section 9e was cross-checked this way.
//
//   node scripts/qa/smtp-sink.mjs [port] [logfile]
//   node scripts/qa/smtp-sink.mjs 2525 /tmp/sink.log
//
// Env:
//   FAIL_PATTERN  regex; recipients matching it are rejected, to exercise retries
//   RAW_DIR       when set, every accepted message is also written there in full as
//                 <n>.eml — phase 5 reads the links and headers back out of these
//   FAIL_CODE     450 (temporary, retried with backoff) or 550 (permanent). Default 450.
//
// Deliberately does not implement STARTTLS, so nodemailer stays in plaintext.

import net from 'node:net'
import fs from 'node:fs'

const port = Number(process.argv[2] ?? 2525)
const logFile = process.argv[3] ?? '/tmp/smtp-sink.log'
const failPattern = process.env.FAIL_PATTERN ? new RegExp(process.env.FAIL_PATTERN) : null
const failCode = process.env.FAIL_CODE ?? '450'
const rawDir = process.env.RAW_DIR ?? ''
if (rawDir) fs.mkdirSync(rawDir, { recursive: true })

let accepted = 0
let rejected = 0

const server = net.createServer((socket) => {
  let buffer = ''
  let inData = false
  // 0 = not authenticating, 1 = expecting a PLAIN/username line, 2 = expecting a password line
  let authStep = 0
  let pendingAuthMech = ''
  let rcpts = []
  let data = ''
  let headers = ''

  socket.write('220 sink.example.test ESMTP InviteFlow-sink\r\n')

  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8')

    for (;;) {
      if (inData) {
        const end = buffer.indexOf('\r\n.\r\n')
        if (end === -1) {
          // Keep the tail in case the terminator straddles two chunks.
          data += buffer.slice(0, Math.max(0, buffer.length - 4))
          buffer = buffer.slice(Math.max(0, buffer.length - 4))
          return
        }
        data += buffer.slice(0, end)
        buffer = buffer.slice(end + 5)
        inData = false
        headers = data.split('\r\n\r\n')[0]
        const subject = /^Subject:\s*(.*)$/im.exec(headers)?.[1] ?? ''
        const msgId = /^X-InviteFlow-Message:\s*(.*)$/im.exec(headers)?.[1] ?? ''
        const campaign = /^X-InviteFlow-Campaign:\s*(.*)$/im.exec(headers)?.[1] ?? ''
        const testMode = /^X-InviteFlow-Test-Mode:\s*(.*)$/im.exec(headers)?.[1] ?? ''
        const intended = /^X-InviteFlow-Intended-Recipient:\s*(.*)$/im.exec(headers)?.[1] ?? ''
        for (const to of rcpts) {
          fs.appendFileSync(
            logFile,
            JSON.stringify({ at: new Date().toISOString(), to, messageId: msgId, campaign, subject, testMode, intended, bytes: data.length }) + '\n'
          )
        }
        if (rawDir) fs.writeFileSync(`${rawDir}/${String(accepted + 1).padStart(5, '0')}.eml`, data)
        accepted += rcpts.length
        rcpts = []
        data = ''
        socket.write('250 2.0.0 Ok: queued\r\n')
        continue
      }

      const nl = buffer.indexOf('\r\n')
      if (nl === -1) return
      const line = buffer.slice(0, nl)
      buffer = buffer.slice(nl + 2)
      const upper = line.toUpperCase()

      if (authStep === 1) {
        // Either the PLAIN payload or the LOGIN username.
        if (pendingAuthMech === 'LOGIN') {
          authStep = 2
          socket.write('334 UGFzc3dvcmQ6\r\n')
        } else {
          authStep = 0
          socket.write('235 2.7.0 Authentication successful (sink accepts anything)\r\n')
        }
        continue
      }
      if (authStep === 2) {
        authStep = 0
        socket.write('235 2.7.0 Authentication successful (sink accepts anything)\r\n')
        continue
      }
      if (upper.startsWith('AUTH ')) {
        const mech = upper.slice(5).trim().split(/\s+/)[0]
        pendingAuthMech = mech
        if (mech === 'PLAIN' && upper.slice(5).trim().split(/\s+/).length > 1) {
          socket.write('235 2.7.0 Authentication successful (sink accepts anything)\r\n')
        } else if (mech === 'LOGIN') {
          authStep = 1
          socket.write('334 VXNlcm5hbWU6\r\n')
        } else {
          authStep = 1
          socket.write('334 \r\n')
        }
        continue
      }
      if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
        // Deliberately does NOT advertise STARTTLS, so nodemailer stays in plaintext.
        // Advertises AUTH (and accepts anything) so the app can be pointed here
        // with ordinary credentials in Settings, with no env gymnastics.
        // Deliberately does NOT advertise STARTTLS, so nodemailer stays in plaintext.
        socket.write('250-sink.example.test\r\n250-SIZE 52428800\r\n250-8BITMIME\r\n250-AUTH PLAIN LOGIN\r\n250 PIPELINING\r\n')
      } else if (upper.startsWith('MAIL FROM')) {
        socket.write('250 2.1.0 Ok\r\n')
      } else if (upper.startsWith('RCPT TO')) {
        const addr = /<([^>]*)>/.exec(line)?.[1] ?? ''
        if (failPattern && failPattern.test(addr)) {
          rejected++
          socket.write(`${failCode} ${failCode.startsWith('4') ? '4.3.2 Try again later' : '5.1.1 No such user'} (sink)\r\n`)
        } else {
          rcpts.push(addr)
          socket.write('250 2.1.5 Ok\r\n')
        }
      } else if (upper.startsWith('DATA')) {
        inData = true
        data = ''
        socket.write('354 End data with <CR><LF>.<CR><LF>\r\n')
      } else if (upper.startsWith('RSET')) {
        rcpts = []
        socket.write('250 2.0.0 Ok\r\n')
      } else if (upper.startsWith('NOOP')) {
        socket.write('250 2.0.0 Ok\r\n')
      } else if (upper.startsWith('QUIT')) {
        socket.write('221 2.0.0 Bye\r\n')
        socket.end()
        return
      } else {
        socket.write('250 2.0.0 Ok\r\n')
      }
    }
  })

  socket.on('error', () => {})
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[sink] listening on 127.0.0.1:${port}, logging to ${logFile}${failPattern ? ` (failing ${failPattern} with ${failCode})` : ''}`)
})

const report = () => console.log(`[sink] accepted=${accepted} rejected=${rejected}`)
process.on('SIGTERM', () => { report(); process.exit(0) })
process.on('SIGINT', () => { report(); process.exit(0) })
setInterval(report, 15000).unref()

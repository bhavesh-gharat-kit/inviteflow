/**
 * scripts/qa/phase5-check.ts — the phase 5 acceptance checks, as assertions.
 *
 *   RAW_DIR=/tmp/sink-raw BASE=http://localhost:3100 npx tsx scripts/qa/phase5-check.ts <campaignId>
 *
 * Reads the messages the SMTP sink actually received (RAW_DIR — see smtp-sink.mjs),
 * so what is checked is what went over the wire, not what the app thinks it sent.
 * Then drives the public routes over real HTTP with no cookies, and confirms the
 * results in the database. Needs the dev server (or `next start`) running.
 */
import 'dotenv/config'
import { readdirSync, readFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
const BASE = (process.env.BASE ?? 'http://localhost:3100').replace(/\/+$/, '')
const RAW_DIR = process.env.RAW_DIR ?? '/tmp/sink-raw'
const campaignId = process.argv[2]
if (!campaignId) throw new Error('usage: phase5-check.ts <campaignId>')

let failures = 0
function check(ok: boolean, what: string, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${!ok && detail ? `\n        ${detail}` : ''}`)
  if (!ok) failures++
}

function decodeQuotedPrintable(s: string): string {
  return s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
}

interface Mail { file: string; headers: string; html: string; text: string; to: string; messageId: number }

function parseMails(): Mail[] {
  const out: Mail[] = []
  for (const f of readdirSync(RAW_DIR).sort()) {
    const raw = readFileSync(`${RAW_DIR}/${f}`, 'utf8')
    const [headers] = raw.split('\r\n\r\n')
    const unfolded = headers.replace(/\r\n[ \t]+/g, ' ')
    if (!new RegExp(`X-InviteFlow-Campaign:\\s*${campaignId}`, 'i').test(unfolded)) continue
    const msgId = Number(/X-InviteFlow-Message:\s*(\d+)/i.exec(unfolded)?.[1])
    // The two alternative parts, each quoted-printable or 7bit.
    const part = (type: string) => {
      const m = new RegExp(`Content-Type: ${type}[^\\r\\n]*\\r\\n(?:[A-Za-z-]+:[^\\r\\n]*\\r\\n)*\\r\\n([\\s\\S]*?)\\r\\n--`, 'i').exec(raw)
      return m ? decodeQuotedPrintable(m[1]) : ''
    }
    out.push({ file: f, headers: unfolded, html: part('text/html'), text: part('text/plain'), to: /^To:\s*(.*)$/im.exec(unfolded)?.[1] ?? '', messageId: msgId })
  }
  return out
}

const hrefs = (html: string) => [...html.matchAll(/<a\b[^>]*?\shref=(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] ?? m[2])
const noFollow = { redirect: 'manual' as const }

async function main() {
  const mails = parseMails()
  console.log(`\n${mails.length} message(s) for campaign ${campaignId} found in ${RAW_DIR}\n`)
  check(mails.length > 0, 'sink received the campaign mail')
  if (mails.length === 0) return

  // ── 1. what went over the wire ────────────────────────────────────────────
  const m0 = mails[0]
  const unsubHeader = /^List-Unsubscribe:\s*<([^>]+)>/im.exec(m0.headers)?.[1] ?? ''
  check(!!unsubHeader.startsWith(`${BASE}/api/t/u/`), 'List-Unsubscribe header present, https one-click endpoint', unsubHeader)
  check(/^List-Unsubscribe-Post:\s*List-Unsubscribe=One-Click\s*$/im.test(m0.headers), 'List-Unsubscribe-Post: List-Unsubscribe=One-Click present')
  check(mails.every((m) => /^List-Unsubscribe:/im.test(m.headers) && /^List-Unsubscribe-Post:/im.test(m.headers)), 'both headers on EVERY message')

  const links = hrefs(m0.html)
  const tracked = links.filter((h) => h.startsWith(`${BASE}/api/t/c/`))
  check(tracked.length === 3, 'three http(s) links rewritten to /api/t/c/…', JSON.stringify(links))
  check(links.includes('mailto:hello@example.test') && links.includes('tel:+911234567890') && links.includes('#top'), 'mailto:, tel: and #anchor untouched')
  const pageUrl = /^List-Unsubscribe:/im.test(m0.headers) ? links.find((h) => h.startsWith(`${BASE}/u/`)) : undefined
  check(!!pageUrl, 'unsubscribe link in the body is the plain /u/<token> page (not rewritten)', JSON.stringify(links))
  check(m0.html.includes(`${BASE}/api/t/o/`), 'open pixel present in the HTML')
  check(!m0.html.includes('example.com/offer'), 'original destination no longer appears in the HTML body')
  check(m0.text.includes('https://example.com/offer?a=1&b=2') && m0.text.includes(`${BASE}/u/`), 'plain-text part: links untouched, unsubscribe URL rendered')

  // Same URL twice in one email -> the same slug. Different message -> different token.
  check(tracked[0] === tracked[2], 'a URL used twice in one email shares one tracked link')
  const tokenOf = (u: string) => u.split('/')[6]
  check(mails.length < 2 || tokenOf(hrefs(mails[1].html).find((h) => h.includes('/api/t/c/'))!) !== tokenOf(tracked[0]), 'each message has its own tracking token')

  // ── 2. tokens carry nothing about the recipient ───────────────────────────
  const email = (await prisma.message.findUniqueOrThrow({ where: { id: m0.messageId }, select: { email: true } })).email
  const urlsOfMail = [...links, unsubHeader, /src="([^"]*\/api\/t\/o\/[^"]*)"/.exec(m0.html)?.[1] ?? ''].join(' ')
  const b64 = (s: string) => Buffer.from(s).toString('base64url')
  check(!urlsOfMail.includes(email) && !urlsOfMail.includes(encodeURIComponent(email)) && !urlsOfMail.includes(b64(email).slice(0, 10)) && !/qa-track/.test(urlsOfMail),
    'no URL in the email contains the address, or its base64')
  const tok = pageUrl!.split('/u/')[1]
  check(/^[A-Za-z0-9_-]{32}$/.test(tok), 'token is 32 url-safe characters (192 random bits)', tok)

  // ── 3. open ───────────────────────────────────────────────────────────────
  const pixel = /src="([^"]*\/api\/t\/o\/[^"]*)"/.exec(m0.html)![1]
  const t0 = Date.now()
  const r1 = await fetch(pixel)
  const ms = Date.now() - t0
  const body = Buffer.from(await r1.arrayBuffer())
  check(r1.status === 200 && r1.headers.get('content-type') === 'image/gif' && body.subarray(0, 3).toString() === 'GIF', `pixel returns a GIF (${ms} ms)`)
  check(/no-store/.test(r1.headers.get('cache-control') ?? ''), 'pixel is not cacheable')
  let row = await prisma.message.findUniqueOrThrow({ where: { id: m0.messageId } })
  const firstOpen = row.openedAt
  check(row.openCount === 1 && firstOpen !== null, 'first open recorded on the right Message', `openCount=${row.openCount}`)
  await fetch(pixel)
  row = await prisma.message.findUniqueOrThrow({ where: { id: m0.messageId } })
  check(row.openCount === 2 && row.openedAt?.getTime() === firstOpen?.getTime(), 'second open increments the count, keeps the first-open time')
  const other = mails.length > 1 ? await prisma.message.findUniqueOrThrow({ where: { id: mails[1].messageId } }) : null
  check(!other || other.openCount === 0, 'a different message was not touched')
  await fetch(pixel, { method: 'HEAD' })
  row = await prisma.message.findUniqueOrThrow({ where: { id: m0.messageId } })
  check(row.openCount === 2, 'HEAD (link scanners) is not counted')

  const forged = 'A'.repeat(32)
  for (const path of [`/api/t/o/${forged}`, '/api/t/o/not-a-token', `/api/t/o/${'%00'.repeat(5)}`, `/api/t/o/${'x'.repeat(5000)}`]) {
    const r = await fetch(`${BASE}${path}`)
    const t = await r.text()
    check(r.status === 404 && !/at .*\(|node_modules|Error:|<html/i.test(t), `forged pixel ${path.slice(0, 40)} -> clean 404`, `${r.status} ${t.slice(0, 120)}`)
  }

  // ── 4. click ──────────────────────────────────────────────────────────────
  const clickUrl = tracked[0]
  const c1 = await fetch(clickUrl, noFollow)
  check(c1.status === 302 && c1.headers.get('location') === 'https://example.com/offer?a=1&b=2', 'click 302s to the stored original (entity-decoded)', `${c1.status} ${c1.headers.get('location')}`)
  row = await prisma.message.findUniqueOrThrow({ where: { id: m0.messageId } })
  const clicks = await prisma.linkClick.findMany({ where: { messageId: m0.messageId }, include: { link: true } })
  check(row.clickCount === 1 && clicks.length === 1 && clicks[0].link.originalUrl === 'https://example.com/offer?a=1&b=2' && clicks[0].link.campaignId === campaignId,
    'click recorded against the right Message and TrackedLink')
  const c2 = await fetch(tracked[1], noFollow)
  check(c2.headers.get('location') === 'https://example.org/second', 'second link goes to its own destination', String(c2.headers.get('location')))

  // ── 5. the redirect cannot be steered ────────────────────────────────────
  const [tok0, slug0] = [tokenOf(clickUrl), clickUrl.split('/')[7]]
  const evil = 'https://evil.example/pwn'
  const attempts = [
    `${BASE}/api/t/c/${tok0}/${slug0}?url=${encodeURIComponent(evil)}&redirect=${encodeURIComponent(evil)}&to=${evil}`, // params are ignored -> still the stored URL
    `${BASE}/api/t/c/${tok0}/${encodeURIComponent(evil)}`,
    `${BASE}/api/t/c/${tok0}/${encodeURIComponent('//evil.example')}`,
    `${BASE}/api/t/c/${tok0}/..%2F..%2F${slug0}`,
    `${BASE}/api/t/c/${encodeURIComponent(evil)}/${slug0}`,
    `${BASE}/api/t/c/${forged}/${slug0}`,
    `${BASE}/api/t/c/${tok0}/ZZZZZZZZ`,
    `${BASE}/api/t/c/${tok0}/${slug0}/extra`,
  ]
  const hostile = (loc: string | null) => !!loc && /evil\.example/.test(loc)
  for (const [i, url] of attempts.entries()) {
    const r = await fetch(url, noFollow)
    const loc = r.headers.get('location')
    const expectStored = i === 0
    const ok = !hostile(loc) && (expectStored ? loc === 'https://example.com/offer?a=1&b=2' : r.status === 404)
    check(ok, `redirect attempt ${i + 1} cannot reach an attacker URL`, `${url.slice(0, 90)} -> ${r.status} ${loc}`)
  }
  // A slug from ANOTHER campaign must not resolve under this campaign's message.
  const foreign = await prisma.trackedLink.findFirst({ where: { campaignId: { not: campaignId } }, select: { slug: true } })
  if (foreign) {
    const r = await fetch(`${BASE}/api/t/c/${tok0}/${foreign.slug}`, noFollow)
    check(r.status === 404, "another campaign's slug does not resolve", String(r.status))
  } else console.log('SKIP  cross-campaign slug (no second campaign with links yet)')
  // Even a poisoned TrackedLink row must not redirect somewhere non-http(s).
  const poisoned = await prisma.trackedLink.create({ data: { campaignId, slug: 'POISON01', originalUrl: 'javascript:alert(1)', urlHash: 'f'.repeat(64) } })
  const pr = await fetch(`${BASE}/api/t/c/${tok0}/POISON01`, noFollow)
  check(pr.status === 404 && !pr.headers.get('location'), 'a non-http(s) URL in the table is still refused at redirect time', `${pr.status} ${pr.headers.get('location')}`)
  await prisma.trackedLink.delete({ where: { id: poisoned.id } })

  // ── 6. unsubscribe ────────────────────────────────────────────────────────
  const victim = mails[mails.length - 1]
  const victimPage = hrefs(victim.html).find((h) => h.startsWith(`${BASE}/u/`))!
  const victimTok = victimPage.split('/u/')[1]
  const victimEmail = (await prisma.message.findUniqueOrThrow({ where: { id: victim.messageId } })).email
  const suppressed = async () => (await prisma.suppression.findUnique({ where: { email: victimEmail } }))?.reason ?? null

  const scan = await fetch(victimPage)
  const scanHtml = await scan.text()
  check(scan.status === 200 && (await suppressed()) === null, 'a plain GET of /u/<token> (a link scanner) does NOT unsubscribe anyone', `status ${scan.status}, suppressed=${await suppressed()}`)
  check(!scanHtml.includes(victimEmail), 'the page does not print the full address')

  const oneClick = await fetch(`${BASE}/api/t/u/${victimTok}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' })
  check(oneClick.status === 200 && (await suppressed()) === 'UNSUBSCRIBED', 'unauthenticated one-click POST suppresses the address', `${oneClick.status} suppressed=${await suppressed()}`)
  const repeat = await fetch(`${BASE}/api/t/u/${victimTok}`, { method: 'POST', body: 'List-Unsubscribe=One-Click' })
  check(repeat.status === 200, 'a repeat POST is idempotent')
  const after = await (await fetch(victimPage)).text()
  check(/unsubscribed/i.test(after) && /Resubscribe/.test(after), 'the page now confirms and offers Resubscribe')

  const ghost = await fetch(`${BASE}/u/${forged}`)
  const ghostBody = await ghost.text()
  check(ghost.status === 404 && !/node_modules|at .*\(.*:\d+:\d+\)/.test(ghostBody), 'unknown /u/<token> -> clean 404 page', String(ghost.status))
  const ghostPost = await fetch(`${BASE}/api/t/u/${forged}`, { method: 'POST', body: 'List-Unsubscribe=One-Click' })
  check(ghostPost.status === 404, 'unknown token on the one-click endpoint -> 404', String(ghostPost.status))
  check((await fetch(`${BASE}/u/not-a-token`)).status === 404, 'malformed token -> 404')

  // Resubscribe only removes an UNSUBSCRIBED row.
  const re = await fetch(`${BASE}/api/t/u/${victimTok}/resubscribe`, { method: 'POST', redirect: 'manual' })
  check([200, 303].includes(re.status) && (await suppressed()) === null, 'Resubscribe removes the suppression', `${re.status} ${await suppressed()}`)
  await fetch(`${BASE}/api/t/u/${victimTok}`, { method: 'POST', body: 'List-Unsubscribe=One-Click' })
  await prisma.suppression.update({ where: { email: victimEmail }, data: { reason: 'BOUNCED' } })
  await fetch(`${BASE}/api/t/u/${victimTok}/resubscribe`, { method: 'POST', redirect: 'manual' })
  check((await suppressed()) === 'BOUNCED', 'Resubscribe does NOT lift a bounce')
  await prisma.suppression.update({ where: { email: victimEmail }, data: { reason: 'UNSUBSCRIBED' } })

  console.log(`\nleft suppressed for the follow-up campaign: ${victimEmail}`)
  console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
}

main()
  .catch((err) => {
    console.error(err)
    failures++
  })
  .finally(async () => {
    await prisma.$disconnect()
    process.exitCode = failures ? 1 : 0
  })

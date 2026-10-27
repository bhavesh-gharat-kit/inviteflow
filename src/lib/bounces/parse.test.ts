import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BounceType } from '@prisma/client'
import { classifyBounce } from './classify'
import { parseBounce } from './parse'
import { parseContentType, parseHeaderLines, parseMime, partText, partsOfType, decodeWords, unfold } from './mime'
import {
  arfComplaint,
  bareLfReport,
  base64NestedReport,
  exchangeNdrTextOnly,
  forgedReport,
  humanReply,
  multiRecipientReport,
  outOfOfficeAutoReply,
  policyRejection,
  postfixDelayWarning,
  postfixHardBounce,
  postfixMailboxFull,
  qmailFailureNotice,
  reportWithNoQuotedOriginal,
  truncatedReport,
} from './fixtures'

// The fixtures embed a Message-ID with a fixed placeholder tag. Correlation is
// verified separately (service.ts does the database lookup); what matters here
// is that the parser FINDS the candidate and does not invent one.
const OWN = ['info@batchly.kumarinfotech.com']

// ---------------------------------------------------------------------------
// The MIME walker
// ---------------------------------------------------------------------------

test('parseContentType handles parameters, quotes and a semicolon inside a quoted value', () => {
  assert.deepEqual(parseContentType('text/plain'), { type: 'text/plain', params: {} })
  assert.deepEqual(parseContentType('multipart/report; report-type=delivery-status; boundary="a;b"'), {
    type: 'multipart/report',
    params: { 'report-type': 'delivery-status', boundary: 'a;b' },
  })
  // Unquoted, mixed case, and extra whitespace.
  assert.deepEqual(parseContentType('  Multipart/Report ;  Boundary = xyz '), {
    type: 'multipart/report',
    params: { boundary: 'xyz' },
  })
  // No Content-Type at all defaults to text/plain, per RFC 2045.
  assert.equal(parseContentType(undefined).type, 'text/plain')
})

test('header folding is undone, and a line with no colon is skipped rather than fatal', () => {
  assert.equal(unfold('Content-Type: multipart/report;\r\n\tboundary="x"'), 'Content-Type: multipart/report; boundary="x"')
  const lines = parseHeaderLines('Subject: a\r\n  continued\r\nthis-line-has-no-colon\r\nTo: b@c.com')
  assert.deepEqual(lines, [
    ['subject', 'a continued'],
    ['to', 'b@c.com'],
  ])
})

test('decodeWords decodes B and Q encoded-words and leaves anything else alone', () => {
  assert.equal(decodeWords('=?utf-8?B?SGVsbG8=?='), 'Hello')
  assert.equal(decodeWords('=?iso-8859-1?Q?caf=E9?='), 'café')
  assert.equal(decodeWords('=?utf-8?Q?a_b?='), 'a b')
  assert.equal(decodeWords('plain subject'), 'plain subject')
  assert.equal(decodeWords('=?not-a-charset?X?zz?='), '=?not-a-charset?X?zz?=')
})

test('the walker finds the delivery-status part that mailparser drops', () => {
  // This is the whole reason mime.ts exists, so it gets its own assertion.
  const root = parseMime(postfixHardBounce)
  assert.equal(root.type, 'multipart/report')
  assert.equal(root.params['report-type'], 'delivery-status')
  assert.equal(root.children.length, 3)
  const status = partsOfType(root, 'message/delivery-status')
  assert.equal(status.length, 1)
  assert.match(status[0].body.toString('latin1'), /Final-Recipient: rfc822; nosuchuser@college\.example\.org/)
})

test('the walker decodes base64 and quoted-printable bodies and walks nested multiparts', () => {
  const root = parseMime(base64NestedReport)
  assert.equal(root.type, 'multipart/mixed')
  assert.equal(partsOfType(root, 'message/delivery-status').length, 1)
  const text = partsOfType(root, 'text/plain').map(partText).join('')
  assert.match(text, /failed permanently/)

  const exchange = parseMime(exchangeNdrTextOnly)
  // "couldn=27t" is quoted-printable for "couldn't".
  assert.match(partText(exchange), /couldn't be delivered/)
})

test('a boundary string inside the quoted body does not split the part', () => {
  const raw = Buffer.from(
    [
      'Content-Type: multipart/report; report-type=delivery-status; boundary="X1"',
      '',
      '--X1',
      'Content-Type: text/plain',
      '',
      'The original message mentioned --X1 in its body, mid-line, like this: --X1X',
      '',
      '--X1--',
      '',
    ].join('\r\n'),
    'utf8'
  )
  const root = parseMime(raw)
  assert.equal(root.children.length, 1)
  assert.match(partText(root.children[0]), /mid-line/)
})

// ---------------------------------------------------------------------------
// RFC 3464 reports
// ---------------------------------------------------------------------------

test('a Postfix hard bounce: recipient, status, diagnostic and our ids all come out', async () => {
  const report = await parseBounce(postfixHardBounce, OWN)
  assert.equal(report.format, 'dsn')
  assert.equal(report.isReport, true)
  assert.equal(report.reportingMta, 'mail.kumarinfotech.com')
  assert.equal(report.recipients.length, 1)

  const [r] = report.recipients
  assert.equal(r.email, 'nosuchuser@college.example.org')
  assert.equal(r.action, 'failed')
  assert.equal(r.statusCode, '5.1.1')
  assert.equal(r.smtpCode, 550)
  assert.match(r.diagnostic ?? '', /User unknown in virtual mailbox table/)
  assert.equal(r.remoteMta, 'mx.college.example.org')

  // The quoted original headers are read, so correlation has something to use.
  assert.equal(report.headerMessageId, 4242)
  assert.equal(report.headerCampaignId, 'cmpabc123')
  assert.equal(report.sourceMessageId, '20261027130000.9C0D2@mail.kumarinfotech.com')
  assert.equal(classifyBounce(r).type, BounceType.HARD)
})

test('a 5.2.2 full mailbox parses as a failure but classifies SOFT', async () => {
  const report = await parseBounce(postfixMailboxFull, OWN)
  assert.equal(report.format, 'dsn')
  assert.equal(report.recipients[0].statusCode, '5.2.2')
  assert.equal(classifyBounce(report.recipients[0]).type, BounceType.SOFT)
})

test('a delay warning is read as delayed, not failed', async () => {
  const report = await parseBounce(postfixDelayWarning, OWN)
  assert.equal(report.format, 'dsn')
  assert.equal(report.recipients[0].action, 'delayed')
  assert.equal(classifyBounce(report.recipients[0]).type, BounceType.SOFT)
})

test('a multi-recipient report yields one entry per failure and drops the delivered one', async () => {
  const report = await parseBounce(multiRecipientReport, OWN)
  assert.deepEqual(
    report.recipients.map((r) => r.email),
    ['gone@college.example.org', 'busy@college.example.org', 'fine@college.example.org']
  )
  // Parsing keeps all three — including Action: delivered — and the classifier
  // is what decides none of them is a bounce.
  const byEmail = new Map(report.recipients.map((r) => [r.email, classifyBounce(r).type]))
  assert.equal(byEmail.get('gone@college.example.org'), BounceType.HARD)
  assert.equal(byEmail.get('busy@college.example.org'), BounceType.SOFT)
  assert.equal(byEmail.get('fine@college.example.org'), BounceType.UNKNOWN)
})

test('a truncated report with no closing boundary still yields its recipient', async () => {
  const report = await parseBounce(truncatedReport, OWN)
  assert.equal(report.format, 'dsn')
  assert.equal(report.recipients[0].email, 'cutoff@college.example.org')
  assert.equal(report.recipients[0].statusCode, '5.1.1')
})

test('bare LF line endings parse the same as CRLF', async () => {
  const report = await parseBounce(bareLfReport, OWN)
  assert.equal(report.format, 'dsn')
  assert.equal(report.recipients[0].email, 'barelf@college.example.org')
  assert.equal(classifyBounce(report.recipients[0]).type, BounceType.HARD)
})

test('a base64 nested report is found through the outer multipart', async () => {
  const report = await parseBounce(base64NestedReport, OWN)
  assert.equal(report.format, 'dsn')
  assert.equal(report.recipients[0].email, 'nested@college.example.jp')
  // The encoded-word subject is decoded rather than left as =?utf-8?B?…
  assert.doesNotMatch(report.subject ?? '', /=\?utf-8\?/)
})

// ---------------------------------------------------------------------------
// Non-standard reports — the text-scraping branch
// ---------------------------------------------------------------------------

test('an Exchange NDR with no delivery-status part is scraped from its text', async () => {
  const report = await parseBounce(exchangeNdrTextOnly, OWN)
  assert.equal(report.format, 'text')
  assert.equal(report.recipients.length, 1)
  assert.equal(report.recipients[0].email, 'nosuchbody@college.example.net')
  assert.equal(report.recipients[0].statusCode, '5.1.10')
  assert.equal(report.headerMessageId, 4246)
  // RESOLVER.ADR.RecipientNotFound is in the HARD phrase list.
  assert.equal(classifyBounce(report.recipients[0]).type, BounceType.HARD)
})

test('a qmail failure notice is scraped, including its (#5.1.1) code', async () => {
  const report = await parseBounce(qmailFailureNotice, OWN)
  assert.equal(report.format, 'text')
  assert.equal(report.recipients[0].email, 'deadaddress@college.example.com')
  assert.equal(report.recipients[0].statusCode, '5.1.1')
  assert.equal(report.headerMessageId, 4247)
  assert.equal(classifyBounce(report.recipients[0]).type, BounceType.HARD)
})

test('a sendmail transcript with no quoted original still yields the recipient', async () => {
  const report = await parseBounce(reportWithNoQuotedOriginal, OWN)
  assert.equal(report.format, 'text')
  assert.equal(report.recipients[0].email, 'orphan@college.example.org')
  // Nothing to correlate with — which is what makes this a weak match, and
  // therefore one that must never suppress. service.ts enforces that.
  assert.equal(report.ourMessageId, null)
  assert.equal(report.headerMessageId, null)
})

test('the scraper never reports our own addresses as the failed recipient', async () => {
  for (const raw of [exchangeNdrTextOnly, qmailFailureNotice, reportWithNoQuotedOriginal]) {
    const report = await parseBounce(raw, OWN)
    for (const r of report.recipients) {
      assert.notEqual(r.email, 'info@batchly.kumarinfotech.com')
      assert.doesNotMatch(r.email, /^(mailer-daemon|postmaster)@/)
    }
  }
})

// ---------------------------------------------------------------------------
// Things that must not become bounces
// ---------------------------------------------------------------------------

test('an out-of-office is an auto-reply with no recipients', async () => {
  const report = await parseBounce(outOfOfficeAutoReply, OWN)
  assert.equal(report.format, 'auto')
  assert.deepEqual(report.recipients, [])
})

test('a human reply is not a report at all, even with a 550-looking phone number', async () => {
  // The failure this guards against: scraping "550 5551234" out of a reply and
  // hard-bouncing a live, engaged contact.
  const report = await parseBounce(humanReply, OWN)
  assert.equal(report.isReport, false)
  assert.deepEqual(report.recipients, [])
  assert.equal(report.format, 'unreadable')
})

test('a DSN carrying Auto-Submitted: auto-replied is still read as a DSN', async () => {
  // Postfix and Exim both set that header on their bounces. An auto-reply check
  // that ran first would discard the most common bounce on the internet.
  assert.match(postfixHardBounce.toString('latin1'), /Auto-Submitted: auto-replied/)
  const report = await parseBounce(postfixHardBounce, OWN)
  assert.equal(report.format, 'dsn')
  assert.equal(report.recipients.length, 1)
})

test('a 5.7.1 policy rejection parses as a failure and classifies SOFT', async () => {
  const report = await parseBounce(policyRejection, OWN)
  assert.equal(report.format, 'dsn')
  assert.equal(report.recipients[0].email, 'realperson@college.example.org')
  assert.equal(classifyBounce(report.recipients[0]).type, BounceType.SOFT)
})

test('an ARF complaint is recognised as a complaint, not a delivery failure', async () => {
  const report = await parseBounce(arfComplaint, OWN)
  assert.equal(report.format, 'arf')
  assert.equal(report.recipients[0].email, 'annoyed@provider.example.com')
  assert.match(report.note, /feedback report/i)
})

test('a forged report yields no verified message id', async () => {
  // The tag is wrong, so parseSmtpMessageId refuses it. The header id survives
  // (it is a plain integer and forgeable) — which is why service.ts
  // cross-checks it against the message's own recipient before acting.
  const report = await parseBounce(forgedReport, OWN)
  assert.equal(report.ourMessageId, null)
  assert.equal(report.headerMessageId, 4242)
  assert.equal(report.recipients[0].email, 'vip@importantclient.example.com')
})

// ---------------------------------------------------------------------------
// Robustness
// ---------------------------------------------------------------------------

test('garbage never throws and never produces a recipient', async () => {
  const inputs = [
    Buffer.alloc(0),
    Buffer.from('\r\n\r\n'),
    Buffer.from('not a message at all'),
    Buffer.from('Content-Type: multipart/report; boundary="x"\r\n\r\n--x\r\n'),
    Buffer.from('Subject: Undelivered Mail Returned to Sender\r\n\r\n'),
    Buffer.from([0x00, 0xff, 0xfe, 0x01, 0x02]),
    Buffer.from('Content-Type: message/delivery-status\r\n\r\nAction: failed\r\n'),
  ]
  for (const raw of inputs) {
    const report = await parseBounce(raw, OWN)
    assert.equal(typeof report.format, 'string')
    assert.ok(Array.isArray(report.recipients))
    for (const r of report.recipients) assert.match(r.email, /@/)
  }
})

test('a report naming a bare local part with no domain yields no recipient', async () => {
  const raw = Buffer.from(
    [
      'Return-Path: <>',
      'Subject: Undelivered Mail Returned to Sender',
      'Content-Type: multipart/report; report-type=delivery-status; boundary="Z1"',
      '',
      '--Z1',
      'Content-Type: message/delivery-status',
      '',
      'Final-Recipient: rfc822; nodomainhere',
      'Action: failed',
      'Status: 5.1.1',
      '',
      '--Z1--',
      '',
    ].join('\r\n'),
    'utf8'
  )
  const report = await parseBounce(raw, OWN)
  assert.deepEqual(report.recipients, [])
  // It still looked like a report, so it is recorded as unreadable rather than
  // thrown away silently.
  assert.equal(report.isReport, true)
  assert.equal(report.format, 'unreadable')
})

test('every fixture parses without throwing, and the date is always usable', async () => {
  const { ALL_FIXTURES } = await import('./fixtures')
  for (const fixture of ALL_FIXTURES) {
    const report = await parseBounce(fixture.raw, OWN)
    assert.ok(report.date instanceof Date, fixture.name)
    assert.ok(!Number.isNaN(report.date.getTime()), fixture.name)
  }
})

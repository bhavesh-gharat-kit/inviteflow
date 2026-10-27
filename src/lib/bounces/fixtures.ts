// lib/bounces/fixtures.ts — bounce messages for the parser tests.
//
// ⚠ READ THIS BEFORE TRUSTING THE COVERAGE CLAIM ⚠
//
// Every fixture in here is **hand-written**, modelled on the shape each mail
// system emits. They are not captures of live traffic. That distinction matters
// and is not a formality: a parser tested only against fixtures is tested
// against the author's idea of a DSN, and the ways real mail servers deviate
// are exactly the ways nobody predicts. Each one says where its shape came
// from, so a future reader can tell a structural claim ("Postfix puts the
// Diagnostic-Code in the delivery-status part") from a cosmetic guess at
// wording.
//
// The live check is a separate thing: `scripts/qa/phase8-setup.ts --send` mails
// genuinely dead addresses at real providers and
// `scripts/qa/phase8-check.ts` reads what actually came back. docs/PLAN.md §9i
// records which formats that run proved and which are still only fixtures.
//
// `scripts/qa/phase8-check.ts --save` writes any real report it reads into
// `src/lib/bounces/fixtures/`, so the corpus becomes real over time.

/** CRLF, because that is what a mail server sends and what the parser must handle. */
const mail = (lines: string[]): Buffer => Buffer.from(lines.join('\r\n'), 'utf8')

export interface Fixture {
  name: string
  /** Where the shape came from, and how confident it is. */
  provenance: string
  raw: Buffer
}

// ---------------------------------------------------------------------------
// 1. RFC 3464 — the standard, as Postfix writes it
// ---------------------------------------------------------------------------

export const postfixHardBounce = mail([
  'Return-Path: <>',
  'From: Mail Delivery System <MAILER-DAEMON@mail.kumarinfotech.com>',
  'To: info@batchly.kumarinfotech.com',
  'Subject: Undelivered Mail Returned to Sender',
  'Date: Tue, 27 Oct 2026 18:30:00 +0530',
  'Message-ID: <20261027130000.9C0D2@mail.kumarinfotech.com>',
  'Auto-Submitted: auto-replied',
  'MIME-Version: 1.0',
  'Content-Type: multipart/report; report-type=delivery-status;',
  '\tboundary="E5C2A.1761573000/mail.kumarinfotech.com"',
  '',
  '--E5C2A.1761573000/mail.kumarinfotech.com',
  'Content-Description: Notification',
  'Content-Type: text/plain; charset=us-ascii',
  '',
  'This is the mail system at host mail.kumarinfotech.com.',
  '',
  'I am sorry to have to inform you that your message could not',
  'be delivered to one or more recipients.',
  '',
  '<nosuchuser@college.example.org>: host mx.college.example.org[203.0.113.9] said:',
  '    550 5.1.1 <nosuchuser@college.example.org>: Recipient address rejected:',
  '    User unknown in virtual mailbox table (in reply to RCPT TO command)',
  '',
  '--E5C2A.1761573000/mail.kumarinfotech.com',
  'Content-Description: Delivery report',
  'Content-Type: message/delivery-status',
  '',
  'Reporting-MTA: dns; mail.kumarinfotech.com',
  'X-Postfix-Queue-ID: E5C2A',
  'X-Postfix-Sender: rfc822; info@batchly.kumarinfotech.com',
  'Arrival-Date: Tue, 27 Oct 2026 18:29:41 +0530',
  '',
  'Final-Recipient: rfc822; nosuchuser@college.example.org',
  'Original-Recipient: rfc822;nosuchuser@college.example.org',
  'Action: failed',
  'Status: 5.1.1',
  'Remote-MTA: dns; mx.college.example.org',
  'Diagnostic-Code: smtp; 550 5.1.1 <nosuchuser@college.example.org>: Recipient address rejected: User unknown in virtual mailbox table',
  '',
  '--E5C2A.1761573000/mail.kumarinfotech.com',
  'Content-Description: Undelivered Message Headers',
  'Content-Type: message/rfc822-headers',
  '',
  'Return-Path: <info@batchly.kumarinfotech.com>',
  'From: Kumarinfotech <info@batchly.kumarinfotech.com>',
  'To: nosuchuser@college.example.org',
  'Subject: You are invited to the hackathon',
  'Message-ID: <if1.4242.TESTTAGTESTT@batchly.kumarinfotech.com>',
  'X-InviteFlow-Campaign: cmpabc123',
  'X-InviteFlow-Message: 4242',
  'List-Unsubscribe: <https://mail.example.com/api/t/u/abc>',
  '',
  '--E5C2A.1761573000/mail.kumarinfotech.com--',
  '',
])

/** A soft bounce: the mailbox is full, which 5.2.2 reports as *permanent*. */
export const postfixMailboxFull = mail([
  'Return-Path: <>',
  'From: MAILER-DAEMON@mail.kumarinfotech.com',
  'To: info@batchly.kumarinfotech.com',
  'Subject: Undelivered Mail Returned to Sender',
  'Date: Tue, 27 Oct 2026 18:31:00 +0530',
  'Message-ID: <20261027130100.AA111@mail.kumarinfotech.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/report; report-type=delivery-status; boundary="BB1"',
  '',
  '--BB1',
  'Content-Type: text/plain; charset=us-ascii',
  '',
  '<full@college.example.org>: host mx.college.example.org said: 552 5.2.2 Mailbox full',
  '',
  '--BB1',
  'Content-Type: message/delivery-status',
  '',
  'Reporting-MTA: dns; mail.kumarinfotech.com',
  '',
  'Final-Recipient: rfc822; full@college.example.org',
  'Action: failed',
  'Status: 5.2.2',
  'Diagnostic-Code: smtp; 552 5.2.2 <full@college.example.org> Mailbox full',
  '',
  '--BB1',
  'Content-Type: message/rfc822-headers',
  '',
  'Message-ID: <if1.4243.TESTTAGTESTT@batchly.kumarinfotech.com>',
  'X-InviteFlow-Message: 4243',
  '',
  '--BB1--',
  '',
])

/** `Action: delayed` — the server has not given up, so neither do we. */
export const postfixDelayWarning = mail([
  'Return-Path: <>',
  'From: MAILER-DAEMON@mail.kumarinfotech.com',
  'To: info@batchly.kumarinfotech.com',
  'Subject: Warning: message E5C2A delayed 4 hours',
  'Date: Tue, 27 Oct 2026 22:30:00 +0530',
  'Message-ID: <20261027170000.DEAD1@mail.kumarinfotech.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/report; report-type=delivery-status; boundary="CC1"',
  '',
  '--CC1',
  'Content-Type: text/plain; charset=us-ascii',
  '',
  'THIS IS A WARNING ONLY. YOU DO NOT NEED TO RESEND YOUR MESSAGE.',
  '',
  '--CC1',
  'Content-Type: message/delivery-status',
  '',
  'Reporting-MTA: dns; mail.kumarinfotech.com',
  '',
  'Final-Recipient: rfc822; slow@college.example.org',
  'Action: delayed',
  'Status: 4.4.1',
  'Diagnostic-Code: smtp; 451 4.4.1 connect to mx.college.example.org: Connection timed out',
  '',
  '--CC1',
  'Content-Type: message/rfc822-headers',
  '',
  'Message-ID: <if1.4244.TESTTAGTESTT@batchly.kumarinfotech.com>',
  '',
  '--CC1--',
  '',
])

/** One report, three recipients, mixed outcomes — including a successful one. */
export const multiRecipientReport = mail([
  'Return-Path: <>',
  'From: MAILER-DAEMON@mail.kumarinfotech.com',
  'To: info@batchly.kumarinfotech.com',
  'Subject: Delivery Status Notification (Failure)',
  'Date: Tue, 27 Oct 2026 19:00:00 +0530',
  'Message-ID: <20261027133000.MULTI@mail.kumarinfotech.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/report; report-type=delivery-status; boundary="DD1"',
  '',
  '--DD1',
  'Content-Type: message/delivery-status',
  '',
  'Reporting-MTA: dns; mail.kumarinfotech.com',
  '',
  'Final-Recipient: rfc822; gone@college.example.org',
  'Action: failed',
  'Status: 5.1.1',
  'Diagnostic-Code: smtp; 550 No such user here',
  '',
  'Final-Recipient: rfc822; busy@college.example.org',
  'Action: failed',
  'Status: 4.2.1',
  'Diagnostic-Code: smtp; 450 Mailbox temporarily disabled',
  '',
  'Final-Recipient: rfc822; fine@college.example.org',
  'Action: delivered',
  'Status: 2.0.0',
  '',
  '--DD1',
  'Content-Type: message/rfc822-headers',
  '',
  'Message-ID: <if1.4245.TESTTAGTESTT@batchly.kumarinfotech.com>',
  '',
  '--DD1--',
  '',
])

// ---------------------------------------------------------------------------
// 2. Non-standard reports
// ---------------------------------------------------------------------------

/**
 * Microsoft Exchange / Office 365. Shape taken from the structure of an
 * Exchange NDR: a long human-readable explanation, the diagnostic as
 * `#550 5.1.10 ... RESOLVER.ADR.RecipientNotFound`, and a
 * `message/delivery-status` part that Exchange *does* include — but the
 * fixture leaves it out on purpose, so the text-scraping branch is exercised
 * against something realistic rather than an invented shape.
 */
export const exchangeNdrTextOnly = mail([
  'Return-Path: <>',
  'From: postmaster@college-example.mail.protection.outlook.com',
  'To: info@batchly.kumarinfotech.com',
  'Subject: Undeliverable: You are invited to the hackathon',
  'Date: Tue, 27 Oct 2026 13:35:00 +0000',
  'Message-ID: <EXCHANGE-NDR-0001@college-example.outlook.com>',
  'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=utf-8',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  'Your message to nosuchbody@college.example.net couldn=27t be delivered.',
  '',
  'nosuchbody wasn=27t found at college.example.net.',
  '',
  'Remote Server returned =27550 5.1.10 RESOLVER.ADR.RecipientNotFound; Recipient',
  'not found by SMTP address lookup=27',
  '',
  'Original message headers:',
  '',
  'Message-ID: <if1.4246.TESTTAGTESTT@batchly.kumarinfotech.com>',
  'X-InviteFlow-Message: 4246',
  '',
])

/**
 * qmail's `qmail-send`. The wording here is qmail's actual boilerplate, which
 * is stable and widely quoted; the codes are the ones it passes through.
 */
export const qmailFailureNotice = mail([
  'Return-Path: <>',
  'From: MAILER-DAEMON@college.example.com',
  'To: info@batchly.kumarinfotech.com',
  'Subject: failure notice',
  'Date: 27 Oct 2026 13:40:00 -0000',
  'Message-ID: <20261027134000.1234.qmail@college.example.com>',
  'Content-Type: text/plain',
  '',
  'Hi. This is the qmail-send program at college.example.com.',
  "I'm afraid I wasn't able to deliver your message to the following addresses.",
  'This is a permanent error; I\'ve given up. Sorry it goes bad.',
  '',
  '<deadaddress@college.example.com>:',
  "Sorry, no mailbox here by that name. (#5.1.1)",
  '',
  '--- Below this line is a copy of the message.',
  '',
  'Return-Path: <info@batchly.kumarinfotech.com>',
  'Message-ID: <if1.4247.TESTTAGTESTT@batchly.kumarinfotech.com>',
  'X-InviteFlow-Message: 4247',
  'Subject: You are invited to the hackathon',
  '',
])

/**
 * A report with no quoted original at all — the correlation has to fall back to
 * the recipient address, which must therefore NOT suppress.
 */
export const reportWithNoQuotedOriginal = mail([
  'Return-Path: <>',
  'From: Mail Delivery Subsystem <MAILER-DAEMON@relay.example.net>',
  'To: info@batchly.kumarinfotech.com',
  'Subject: Returned mail: see transcript for details',
  'Date: Tue, 27 Oct 2026 13:45:00 +0000',
  'Message-ID: <SENDMAIL-0001@relay.example.net>',
  'Content-Type: text/plain',
  '',
  'The original message was received at Tue, 27 Oct 2026 13:44:00 +0000',
  'from mail.kumarinfotech.com',
  '',
  '   ----- The following addresses had permanent fatal errors -----',
  '<orphan@college.example.org>',
  '    (reason: 550 5.1.1 User unknown)',
  '',
  '   ----- Transcript of session follows -----',
  '... while talking to mx.college.example.org.:',
  '>>> RCPT To:<orphan@college.example.org>',
  '<<< 550 5.1.1 <orphan@college.example.org>... User unknown',
  '550 5.1.1 <orphan@college.example.org>... User unknown',
  '',
])

// ---------------------------------------------------------------------------
// 3. Things that must NOT be treated as bounces
// ---------------------------------------------------------------------------

/** An out-of-office. A recipient on holiday is the opposite of a dead address. */
export const outOfOfficeAutoReply = mail([
  'Return-Path: <principal@college.example.org>',
  'From: "Principal" <principal@college.example.org>',
  'To: info@batchly.kumarinfotech.com',
  'Subject: Automatic reply: You are invited to the hackathon',
  'Date: Tue, 27 Oct 2026 13:50:00 +0000',
  'Message-ID: <OOF-0001@college.example.org>',
  'Auto-Submitted: auto-replied',
  'X-Auto-Response-Suppress: All',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'I am out of the office until 5 November with limited access to email.',
  'For urgent matters please contact the administration office on 550 1234.',
  '',
])

/**
 * A human reply. The 550 in the phone number is deliberate: a scraper that
 * grabs any three-digit number near an address would turn this into a hard
 * bounce for a real, live, engaged contact.
 */
export const humanReply = mail([
  'Return-Path: <hod@college.example.org>',
  'From: "Head of Department" <hod@college.example.org>',
  'To: info@batchly.kumarinfotech.com',
  'Subject: Re: You are invited to the hackathon',
  'Date: Tue, 27 Oct 2026 13:55:00 +0000',
  'Message-ID: <HUMAN-0001@college.example.org>',
  'In-Reply-To: <if1.4248.TESTTAGTESTT@batchly.kumarinfotech.com>',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Thanks for the invitation. We would like to send two teams.',
  'Please call me on 550 5551234 to confirm the details, or reply to',
  'hod@college.example.org.',
  '',
])

/** A spam-filter rejection. Permanent, but about the sender, not the address. */
export const policyRejection = mail([
  'Return-Path: <>',
  'From: MAILER-DAEMON@mail.kumarinfotech.com',
  'To: info@batchly.kumarinfotech.com',
  'Subject: Undelivered Mail Returned to Sender',
  'Date: Tue, 27 Oct 2026 14:00:00 +0000',
  'Message-ID: <POLICY-0001@mail.kumarinfotech.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/report; report-type=delivery-status; boundary="EE1"',
  '',
  '--EE1',
  'Content-Type: message/delivery-status',
  '',
  'Reporting-MTA: dns; mail.kumarinfotech.com',
  '',
  'Final-Recipient: rfc822; realperson@college.example.org',
  'Action: failed',
  'Status: 5.7.1',
  'Diagnostic-Code: smtp; 550 5.7.1 Message rejected due to content restrictions and sender reputation',
  '',
  '--EE1',
  'Content-Type: message/rfc822-headers',
  '',
  'Message-ID: <if1.4249.TESTTAGTESTT@batchly.kumarinfotech.com>',
  'X-InviteFlow-Message: 4249',
  '',
  '--EE1--',
  '',
])

// ---------------------------------------------------------------------------
// 4. Awkward encodings and structures
// ---------------------------------------------------------------------------

/** base64 parts, a nested multipart, and an encoded-word Subject. */
export const base64NestedReport = mail([
  'Return-Path: <>',
  'From: MAILER-DAEMON@mail.example.jp',
  'To: info@batchly.kumarinfotech.com',
  'Subject: =?utf-8?B?VW5kZWxpdmVyZWQ6IOmAgeS/oeOBruWkseaVlw==?=',
  'Date: Tue, 27 Oct 2026 14:05:00 +0000',
  'Message-ID: <B64-0001@mail.example.jp>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="OUTER"',
  '',
  '--OUTER',
  'Content-Type: multipart/report; report-type=delivery-status; boundary="INNER"',
  '',
  '--INNER',
  'Content-Type: text/plain; charset=utf-8',
  'Content-Transfer-Encoding: base64',
  '',
  // "Delivery to the following recipient failed permanently."
  Buffer.from('Delivery to the following recipient failed permanently.\r\n', 'utf8').toString('base64'),
  '',
  '--INNER',
  'Content-Type: message/delivery-status',
  '',
  'Reporting-MTA: dns; mail.example.jp',
  '',
  'Final-Recipient: rfc822; nested@college.example.jp',
  'Action: failed',
  'Status: 5.1.1',
  'Diagnostic-Code: smtp; 550 5.1.1 user unknown',
  '',
  '--INNER',
  'Content-Type: message/rfc822-headers',
  '',
  'Message-ID: <if1.4250.TESTTAGTESTT@batchly.kumarinfotech.com>',
  '',
  '--INNER--',
  '',
  '--OUTER--',
  '',
])

/** A truncated report: no closing boundary, cut off mid-part. */
export const truncatedReport = mail([
  'Return-Path: <>',
  'From: MAILER-DAEMON@mail.example.net',
  'To: info@batchly.kumarinfotech.com',
  'Subject: Undelivered Mail Returned to Sender',
  'Date: Tue, 27 Oct 2026 14:10:00 +0000',
  'Message-ID: <TRUNC-0001@mail.example.net>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/report; report-type=delivery-status; boundary="FF1"',
  '',
  '--FF1',
  'Content-Type: message/delivery-status',
  '',
  'Reporting-MTA: dns; mail.example.net',
  '',
  'Final-Recipient: rfc822; cutoff@college.example.org',
  'Action: failed',
  'Status: 5.1.1',
  'Diagnostic-Code: smtp; 550 user unk',
])

/** Bare LF line endings throughout, which plenty of systems emit. */
export const bareLfReport = Buffer.from(
  [
    'Return-Path: <>',
    'From: MAILER-DAEMON@mail.example.net',
    'To: info@batchly.kumarinfotech.com',
    'Subject: Undelivered Mail Returned to Sender',
    'Date: Tue, 27 Oct 2026 14:15:00 +0000',
    'Message-ID: <BARELF-0001@mail.example.net>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/report; report-type=delivery-status; boundary="GG1"',
    '',
    '--GG1',
    'Content-Type: message/delivery-status',
    '',
    'Reporting-MTA: dns; mail.example.net',
    '',
    'Final-Recipient: rfc822; barelf@college.example.org',
    'Action: failed',
    'Status: 5.1.1',
    'Diagnostic-Code: smtp; 550 5.1.1 unknown user',
    '',
    '--GG1--',
    '',
  ].join('\n'),
  'utf8'
)

/** An ARF complaint — somebody pressed "report spam". */
export const arfComplaint = mail([
  'From: complaints@provider.example.com',
  'To: info@batchly.kumarinfotech.com',
  'Subject: FW: You are invited to the hackathon',
  'Date: Tue, 27 Oct 2026 14:20:00 +0000',
  'Message-ID: <ARF-0001@provider.example.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/report; report-type=feedback-report; boundary="HH1"',
  '',
  '--HH1',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'This is an email abuse report for an email message received on 27 Oct 2026.',
  '',
  '--HH1',
  'Content-Type: message/feedback-report',
  '',
  'Feedback-Type: abuse',
  'User-Agent: ProviderFBL/1.0',
  'Version: 1',
  'Original-Mail-From: info@batchly.kumarinfotech.com',
  'Original-Rcpt-To: annoyed@provider.example.com',
  'Reporting-MTA: dns; fbl.provider.example.com',
  '',
  '--HH1',
  'Content-Type: message/rfc822-headers',
  '',
  'Message-ID: <if1.4251.TESTTAGTESTT@batchly.kumarinfotech.com>',
  'X-InviteFlow-Message: 4251',
  '',
  '--HH1--',
  '',
])

/**
 * A forged report. Shaped exactly like a real DSN, naming a real contact, but
 * quoting a Message-ID whose HMAC tag is wrong — which is all an attacker can
 * do without the signing secret.
 */
export const forgedReport = mail([
  'Return-Path: <>',
  'From: MAILER-DAEMON@attacker.example.com',
  'To: info@batchly.kumarinfotech.com',
  'Subject: Undelivered Mail Returned to Sender',
  'Date: Tue, 27 Oct 2026 14:25:00 +0000',
  'Message-ID: <FORGED-0001@attacker.example.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/report; report-type=delivery-status; boundary="II1"',
  '',
  '--II1',
  'Content-Type: message/delivery-status',
  '',
  'Reporting-MTA: dns; attacker.example.com',
  '',
  'Final-Recipient: rfc822; vip@importantclient.example.com',
  'Action: failed',
  'Status: 5.1.1',
  'Diagnostic-Code: smtp; 550 5.1.1 User unknown',
  '',
  '--II1',
  'Content-Type: message/rfc822-headers',
  '',
  'Message-ID: <if1.4242.AAAAAAAAAAAA@batchly.kumarinfotech.com>',
  'X-InviteFlow-Message: 4242',
  '',
  '--II1--',
  '',
])

export const ALL_FIXTURES: Fixture[] = [
  { name: 'postfixHardBounce', provenance: 'Structure from a real Postfix multipart/report; wording is Postfix boilerplate.', raw: postfixHardBounce },
  { name: 'postfixMailboxFull', provenance: 'Postfix structure; 5.2.2 is the standard full-mailbox code.', raw: postfixMailboxFull },
  { name: 'postfixDelayWarning', provenance: 'Postfix delay warning; Action: delayed is from RFC 3464.', raw: postfixDelayWarning },
  { name: 'multiRecipientReport', provenance: 'RFC 3464 §2.3 — several per-recipient groups in one report.', raw: multiRecipientReport },
  { name: 'exchangeNdrTextOnly', provenance: 'Exchange NDR wording and RESOLVER.ADR codes; delivery-status part deliberately omitted.', raw: exchangeNdrTextOnly },
  { name: 'qmailFailureNotice', provenance: "qmail-send's boilerplate, which is stable and widely quoted.", raw: qmailFailureNotice },
  { name: 'reportWithNoQuotedOriginal', provenance: 'sendmail transcript format; no original headers at all.', raw: reportWithNoQuotedOriginal },
  { name: 'outOfOfficeAutoReply', provenance: 'Exchange out-of-office headers (Auto-Submitted, X-Auto-Response-Suppress).', raw: outOfOfficeAutoReply },
  { name: 'humanReply', provenance: 'Invented, to prove a human reply is never scraped as a bounce.', raw: humanReply },
  { name: 'policyRejection', provenance: '5.7.1 content/reputation rejection, the shape providers send when blocking a sender.', raw: policyRejection },
  { name: 'base64NestedReport', provenance: 'Invented, to exercise base64, a nested multipart and an encoded-word subject.', raw: base64NestedReport },
  { name: 'truncatedReport', provenance: 'Invented: a report cut off mid-part with no closing boundary.', raw: truncatedReport },
  { name: 'bareLfReport', provenance: 'Invented: bare LF line endings instead of CRLF.', raw: bareLfReport },
  { name: 'arfComplaint', provenance: 'RFC 5965 feedback report.', raw: arfComplaint },
  { name: 'forgedReport', provenance: 'Invented attack: a well-formed DSN with a wrong HMAC tag.', raw: forgedReport },
]

/**
 * scripts/qa/phase8-verp-probe.ts — is VERP actually available on this host?
 *
 *   npx tsx scripts/qa/phase8-verp-probe.ts
 *
 * VERP (Variable Envelope Return Path) is the better of the two ways to
 * correlate a bounce with the mail that caused it: put the message id in the
 * envelope sender, and the DSN is *addressed* to a unique mailbox, so nothing
 * has to be parsed. lib/bounces/message-id.ts chose the other way — a signed
 * Message-ID — and this script is the evidence for that choice rather than an
 * assumption about what shared hosting allows.
 *
 * It asks the real mail server one question: will it let the authenticated
 * account use a MAIL FROM that is not its own address? Everything is done with
 * nodemailer's `envelope` option, and the probe is addressed to the sending
 * mailbox itself, so a server that *does* allow it has sent one mail to its
 * own operator rather than to a stranger.
 *
 * A pass here is only half of what VERP needs. The other half is that
 * `bounce+anything@domain` must route back to a real mailbox (plus-addressing
 * or a catch-all), which no client-side probe can determine — that is a
 * question for whoever administers the mail host.
 */
import 'dotenv/config'
import { createSmtpTransport, getSmtpConfig } from '@/lib/sending/smtp'

async function main(): Promise<void> {
  const config = await getSmtpConfig()
  if (!config.host || !config.user || !config.password) {
    console.error('SMTP is not configured (host, user and password are all needed). Nothing probed.')
    process.exit(2)
  }

  const domain = config.fromEmail.split('@')[1]
  const verpSender = `bounce+probe-12345@${domain}`

  console.info(`host       ${config.host}:${config.port} (secure=${config.secure})`)
  console.info(`account    ${config.user}`)
  console.info(`envelope   MAIL FROM: <${verpSender}>`)
  console.info(`header     From: <${config.fromEmail}>`)
  console.info(`recipient  ${config.user}  (itself — a pass must not mail a stranger)`)
  console.info('')

  const transport = createSmtpTransport(config)
  try {
    const info = await transport.sendMail({
      envelope: { from: verpSender, to: config.user },
      from: config.fromEmail,
      to: config.user,
      subject: 'InviteFlow VERP probe — ignore',
      text: [
        'This message exists only to find out whether this mail account is allowed',
        'to use a Variable Envelope Return Path.',
        '',
        `If the Return-Path of this message reads <${verpSender}>, the server accepted`,
        'an envelope sender other than the account address, and VERP is worth pursuing.',
        'If it reads the account address instead, the server rewrote it, and VERP would',
        'silently not work.',
      ].join('\n'),
    })
    console.info('RESULT: ACCEPTED — the server took a non-account MAIL FROM.')
    console.info(`        accepted: ${info.accepted.join(', ') || '(none)'}`)
    console.info(`        response: ${info.response}`)
    console.info('')
    console.info('Still to check by hand before relying on VERP:')
    console.info('  1. Open the probe in the mailbox and read its Return-Path header. Some')
    console.info('     servers accept the MAIL FROM and then rewrite it, which looks like a')
    console.info('     pass here but loses the id.')
    console.info(`  2. Ask the mail host whether bounce+*@${domain} is routed to a mailbox.`)
    console.info('     Without that, every DSN is addressed to a nonexistent mailbox.')
  } catch (err) {
    const e = err as { message?: string; responseCode?: number; response?: string; code?: string }
    console.info('RESULT: REFUSED — this account may not use a non-account envelope sender.')
    console.info(`        code:     ${e.responseCode ?? e.code ?? '(none)'}`)
    console.info(`        response: ${e.response ?? e.message ?? String(err)}`)
    console.info('')
    console.info('VERP is not available here. The signed Message-ID in')
    console.info('lib/bounces/message-id.ts is the correlation path, which is what is built.')
  } finally {
    transport.close()
  }
}

main().catch((err) => {
  console.error('probe failed:', err)
  process.exit(1)
})

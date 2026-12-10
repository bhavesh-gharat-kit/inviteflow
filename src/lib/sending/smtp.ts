// lib/sending/smtp.ts
//
// SMTP transport + one-off system mail (credentials emails, test emails).
//
// Three deliberately separate steps, so phase 4's dispatcher can reuse the
// first two and supply its own pooled/reused transport:
//
//   getSmtpConfig()        Settings layer → plain config object (never env directly)
//   createSmtpTransport()  config → nodemailer transport
//   buildMessage()         config + content → nodemailer message
//   sendMail()             all of the above, for a single transactional email

import nodemailer, { type SendMailOptions, type Transporter } from 'nodemailer'
import { getSetting } from '@/lib/settings'

export interface SmtpConfig {
  host: string
  port: number
  secure: boolean
  user: string
  password: string
  fromName: string
  fromEmail: string
  replyTo: string
}

export interface MailAttachment {
  filename: string
  content: Buffer | string
  contentType: string
}

export interface MailInput {
  to: string
  subject: string
  html: string
  text: string
  /** Phase 6: the .ics that rides along on an RSVP confirmation. */
  attachments?: MailAttachment[]
}

export interface SendResult {
  messageId: string
}

/** Thrown before any network call when the Settings are incomplete. */
export class SmtpNotConfiguredError extends Error {
  constructor(public readonly missing: string[]) {
    super(`SMTP is not configured — missing: ${missing.join(', ')}. Set it under Settings → SMTP.`)
    this.name = 'SmtpNotConfiguredError'
  }
}

export async function getSmtpConfig(): Promise<SmtpConfig> {
  const [host, port, secure, user, password, fromName, fromEmail, replyTo] = await Promise.all([
    getSetting('smtpHost'),
    getSetting('smtpPort'),
    getSetting('smtpSecure'),
    getSetting('smtpUser'),
    getSetting('smtpPassword'),
    getSetting('mailFromName'),
    getSetting('mailFromEmail'),
    getSetting('mailReplyTo'),
  ])
  return {
    host: host.trim(),
    port,
    secure,
    user: user.trim(),
    password,
    fromName: fromName.trim(),
    // The login is usually the mailbox address, so it is a sane From fallback.
    fromEmail: (fromEmail.trim() || (user.includes('@') ? user.trim() : '')),
    replyTo: replyTo.trim(),
  }
}

export function assertSmtpConfigured(config: SmtpConfig): void {
  const missing: string[] = []
  if (!config.host) missing.push('host')
  if (!config.fromEmail) missing.push('from email')
  // Credentials are all-or-nothing: a username with no password is a half-finished setup.
  if (config.user && !config.password) missing.push('password')
  if (missing.length > 0) throw new SmtpNotConfiguredError(missing)
}

/**
 * The name this machine announces in EHLO.
 *
 * Left alone, nodemailer uses os.hostname() only when it contains a dot; on a
 * VPS with a bare hostname it announces the literal `[127.0.0.1]`. The relay
 * (mail.kumarinfotech.com) still answers `250 OK`, so every send is logged as
 * delivered, but Gmail then shows the message neither in the inbox nor in
 * spam. Announcing a real name that resolves to this server fixes it — the
 * same fix Batchly on this host needed.
 *
 * SMTP_HELO_NAME wins; otherwise the host of NEXTAUTH_URL, since the app is
 * served from the machine that sends its mail. A value without a dot is
 * ignored because it is no better than what nodemailer would pick.
 */
export function smtpHeloName(env: Record<string, string | undefined> = process.env): string | undefined {
  const explicit = env.SMTP_HELO_NAME?.trim()
  if (explicit) return explicit
  try {
    const host = new URL(env.NEXTAUTH_URL ?? '').hostname
    return host.includes('.') ? host : undefined
  } catch {
    return undefined
  }
}

export function createSmtpTransport(config: SmtpConfig): Transporter {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    name: smtpHeloName(),
    auth: config.user ? { user: config.user, pass: config.password } : undefined,
    // A dead host must fail an admin's request in seconds, not hang it.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })
}

export function buildMessage(config: SmtpConfig, input: MailInput): SendMailOptions {
  return {
    from: config.fromName ? { name: config.fromName, address: config.fromEmail } : config.fromEmail,
    to: input.to,
    replyTo: config.replyTo || undefined,
    subject: input.subject,
    html: input.html,
    text: input.text,
    attachments: input.attachments?.length ? input.attachments : undefined,
  }
}

/**
 * Send one transactional system email. Throws on failure — callers decide
 * whether that is fatal (see describeMailError for a user-facing message).
 *
 * sendTestMode only diverts *campaign* mail. System email is transactional —
 * an account's credentials must reach that person — so it always goes to the
 * real recipient; the log line just says which path was taken.
 */
export async function sendMail(input: MailInput): Promise<SendResult> {
  const config = await getSmtpConfig()
  assertSmtpConfigured(config)

  const testMode = await getSetting('sendTestMode')
  console.info(
    testMode
      ? `[mail] sendTestMode is ON, but "${input.subject}" is a system email: delivering to the real recipient ${input.to} (not diverted to test addresses)`
      : `[mail] sendTestMode is off: delivering system email "${input.subject}" to ${input.to}`
  )

  const transport = createSmtpTransport(config)
  try {
    const info = await transport.sendMail(buildMessage(config, input))
    console.info(`[mail] sent "${input.subject}" to ${input.to} (${info.messageId})`)
    return { messageId: info.messageId }
  } catch (err) {
    console.error(`[mail] FAILED sending "${input.subject}" to ${input.to}:`, describeMailError(err))
    throw err
  } finally {
    transport.close()
  }
}

/** A short, human-readable reason for a failed send. Never contains credentials. */
export function describeMailError(err: unknown): string {
  if (err instanceof SmtpNotConfiguredError) return err.message
  if (err instanceof Error) {
    const code = (err as { code?: string }).code
    const response = (err as { response?: string }).response
    const detail = response && !err.message.includes(response) ? ` (${response})` : ''
    return `${err.message}${detail}${code ? ` [${code}]` : ''}`
  }
  return 'Unknown SMTP error'
}

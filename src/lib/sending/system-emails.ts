// lib/sending/system-emails.ts — content for transactional system emails.
// Pure functions: they build a MailInput, smtp.ts sends it.

import { getSetting } from '@/lib/settings'
import type { MailInput } from '@/lib/sending/smtp'

function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function shell(orgName: string, bodyHtml: string): string {
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f172a">
  <h2 style="margin:0 0 16px;font-size:18px">${esc(orgName)} · InviteFlow</h2>
  ${bodyHtml}
</div>`
}

export async function credentialsEmail(args: {
  to: string
  name: string
  password: string
  reason: 'created' | 'reset'
}): Promise<MailInput> {
  const [orgName, baseUrl] = await Promise.all([getSetting('orgName'), getSetting('appBaseUrl')])
  const loginUrl = `${baseUrl.replace(/\/+$/, '')}/login`
  const created = args.reason === 'created'

  const subject = created ? `Your InviteFlow account` : `Your InviteFlow password was reset`
  const intro = created
    ? `An administrator has created an InviteFlow account for you.`
    : `An administrator has reset your InviteFlow password.`

  const html = shell(
    orgName,
    `<p>Hi ${esc(args.name)},</p>
  <p>${intro}</p>
  <table style="margin:16px 0;border-collapse:collapse">
    <tr><td style="padding:4px 12px 4px 0;color:#64748b">Sign in</td><td><a href="${esc(loginUrl)}">${esc(loginUrl)}</a></td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#64748b">Email</td><td>${esc(args.to)}</td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#64748b">Temporary password</td><td><code style="font-size:15px;background:#f1f5f9;padding:2px 6px;border-radius:4px">${esc(args.password)}</code></td></tr>
  </table>
  <p>You will be asked to choose a new password the first time you sign in.</p>
  <p style="color:#64748b;font-size:12px">If you were not expecting this, you can ignore this email.</p>`
  )

  const text = `Hi ${args.name},

${intro}

Sign in:            ${loginUrl}
Email:              ${args.to}
Temporary password: ${args.password}

You will be asked to choose a new password the first time you sign in.

If you were not expecting this, you can ignore this email.`

  return { to: args.to, subject, html, text }
}

export async function testEmail(args: { to: string }): Promise<MailInput> {
  const orgName = await getSetting('orgName')
  return {
    to: args.to,
    subject: 'InviteFlow SMTP test',
    html: shell(
      orgName,
      `<p>This is a test email from InviteFlow.</p><p>If you can read it, your SMTP settings work.</p>`
    ),
    text: 'This is a test email from InviteFlow.\n\nIf you can read it, your SMTP settings work.',
  }
}

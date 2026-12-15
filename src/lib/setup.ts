// lib/setup.ts — "is this app ready to send, and what is the next thing to do?"
//
// One place that answers it, used by the Home checklist, the wizard and the setup
// screen, so they can never disagree about whether email is connected.

import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/settings'
import { assertSmtpConfigured, getSmtpConfig } from '@/lib/sending/smtp'

export interface SetupStatus {
  /** SMTP host, login and a From address are all present. */
  emailConnected: boolean
  hasPeople: boolean
  /** At least one message has left DRAFT. */
  hasSent: boolean
  /** While on, nothing reaches the real audience. */
  testMode: boolean
  testAddresses: string[]
  /** "Name <address>" as recipients will see it; '' until email is set up. */
  sender: string
}

export async function getSetupStatus(): Promise<SetupStatus> {
  const [smtp, people, sent, testMode, testAddresses] = await Promise.all([
    getSmtpConfig(),
    prisma.contact.count({ take: 1 }),
    prisma.campaign.count({ where: { status: { not: 'DRAFT' } }, take: 1 }),
    getSetting('sendTestMode'),
    getSetting('sendTestEmails'),
  ])

  let emailConnected = true
  try {
    assertSmtpConfigured(smtp)
  } catch {
    emailConnected = false
  }

  return {
    emailConnected,
    hasPeople: people > 0,
    hasSent: sent > 0,
    testMode,
    testAddresses,
    sender: emailConnected ? (smtp.fromName ? `${smtp.fromName} <${smtp.fromEmail}>` : smtp.fromEmail) : '',
  }
}

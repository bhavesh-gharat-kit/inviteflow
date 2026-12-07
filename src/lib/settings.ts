// lib/settings.ts
//
// Cached read layer over the `settings` key/value table.
//
// Resolution order for every key:   DB row (non-blank)  >  env var  >  hardcoded default
//
// That ordering is what lets SMTP credentials and send throttles be edited in
// the admin UI without a redeploy, while still booting correctly on a fresh
// database from env alone.
//
// Every key is declared once in SETTING_SPECS below. The admin settings screen
// renders itself from those specs, so adding a setting means adding one entry
// here — no form or API changes.

import { prisma } from '@/lib/prisma'

export type SettingType = 'string' | 'int' | 'bool' | 'csv'

export type SettingGroup = 'app' | 'smtp' | 'send' | 'bounce' | 'org' | 'auth'

/** Heading for each group on the settings screen (the type forces a new group to be named here). */
export const SETTING_GROUP_LABELS: Record<SettingGroup, string> = {
  app: 'Application',
  smtp: 'SMTP & sender',
  send: 'Sending & throttle',
  bounce: 'Bounce handling (IMAP)',
  org: 'Organisation & branding',
  auth: 'Sign-in security',
}

export interface SettingSpec {
  type: SettingType
  /** env var consulted when the DB row is missing or blank */
  env?: string
  /** last-resort default. MUST be the safe value for anything security-related. */
  default: string
  /** never returned to the client in full; the API masks it */
  secret?: boolean
  group: SettingGroup
  label: string
  help?: string
  /** int only: inclusive bounds, enforced by the settings schema on client and server */
  min?: number
  max?: number
}

// ---------------------------------------------------------------------------
// Declarations
// ---------------------------------------------------------------------------

export const SETTING_SPECS = {
  // ─── App ───────────────────────────────────────────────────────────────────
  appBaseUrl: {
    type: 'string',
    env: 'NEXTAUTH_URL',
    default: 'http://localhost:3000',
    group: 'app',
    label: 'Public base URL',
    help: 'Every tracking, unsubscribe and RSVP link in an outgoing email is built from this. Must be the public URL in production.',
  },

  // ─── SMTP ──────────────────────────────────────────────────────────────────
  smtpHost: { type: 'string', env: 'SMTP_HOST', default: '', group: 'smtp', label: 'SMTP host' },
  smtpPort: { type: 'int', min: 1, max: 65535, env: 'SMTP_PORT', default: '587', group: 'smtp', label: 'SMTP port' },
  smtpSecure: {
    type: 'bool',
    env: 'SMTP_SECURE',
    default: 'false',
    group: 'smtp',
    label: 'Implicit TLS (port 465)',
    help: 'Off means STARTTLS on port 587, which is what mail.kumarinfotech.com uses.',
  },
  smtpUser: { type: 'string', env: 'SMTP_USER', default: '', group: 'smtp', label: 'SMTP username' },
  smtpPassword: {
    type: 'string',
    env: 'SMTP_PASSWORD',
    default: '',
    secret: true,
    group: 'smtp',
    label: 'SMTP password',
  },
  mailFromName: { type: 'string', env: 'MAIL_FROM_NAME', default: 'Kumarinfotech', group: 'smtp', label: 'From name' },
  mailFromEmail: { type: 'string', env: 'MAIL_FROM_EMAIL', default: '', group: 'smtp', label: 'From email' },
  mailReplyTo: { type: 'string', env: 'MAIL_REPLY_TO', default: '', group: 'smtp', label: 'Reply-To' },

  // ─── Send safety + throttle ────────────────────────────────────────────────
  sendTestMode: {
    type: 'bool',
    env: 'SEND_TEST_MODE',
    default: 'true', // fail safe: never surprise-send to a real audience
    group: 'send',
    label: 'Test mode',
    help: 'On: campaigns deliver only to the test addresses below, never the real audience.',
  },
  sendTestEmails: {
    type: 'csv',
    env: 'SEND_TEST_EMAILS',
    default: '',
    group: 'send',
    label: 'Test addresses',
  },
  sendDelayMs: {
    type: 'int', min: 0, max: 600000,
    env: 'SEND_DELAY_MS',
    default: '10000',
    group: 'send',
    label: 'Delay between emails (ms)',
  },
  sendBatchSize: {
    type: 'int', min: 1, max: 1000,
    env: 'SEND_BATCH_SIZE',
    default: '50',
    group: 'send',
    label: 'Emails per SMTP connection',
    help: 'The connection is closed and reopened after this many, to stay under provider per-session limits.',
  },
  sendConcurrency: {
    type: 'int', min: 1, max: 20,
    env: 'SEND_CONCURRENCY',
    default: '1',
    group: 'send',
    label: 'Parallel SMTP connections',
  },
  sendMaxPerHour: {
    type: 'int', min: 1, max: 100000,
    env: 'SEND_MAX_PER_HOUR',
    default: '300',
    group: 'send',
    label: 'Max emails per hour',
    help: 'Conservative until the mail host confirms its real cap. Exceeding it can get the account throttled mid-campaign.',
  },
  sendMaxPerDay: { type: 'int', min: 1, max: 1000000, env: 'SEND_MAX_PER_DAY', default: '2000', group: 'send', label: 'Max emails per day' },
  sendQuietHours: {
    type: 'string',
    env: 'SEND_QUIET_HOURS',
    default: '22-7',
    group: 'send',
    label: 'Quiet hours',
    // "Blank disables" was wrong, and the phase 8 QA run is what caught it: a
    // blank DB value falls back to the env var by design (DB > env > default),
    // so clearing this field re-enables whatever SEND_QUIET_HOURS says. Any
    // value that is not an hour range disables the window, so "off" does it.
    help: 'Local-time window when nothing is sent, as startHour-endHour (e.g. 22-7). Enter "off" to disable — leaving it blank falls back to the SEND_QUIET_HOURS environment variable instead.',
  },
  sendPerDomainPerMinute: {
    type: 'int', min: 1, max: 1000,
    env: 'SEND_PER_DOMAIN_PER_MINUTE',
    default: '12',
    group: 'send',
    label: 'Max per minute to one domain',
    help: 'Protects inbox placement when a list is heavy on one provider (e.g. gmail.com).',
  },
  sendMaxAttempts: {
    type: 'int', min: 1, max: 10,
    env: 'SEND_MAX_ATTEMPTS',
    default: '3',
    group: 'send',
    label: 'Attempts before giving up',
    help: 'A retryable SMTP error (temporary failure, dropped connection) is retried with exponential backoff until this many attempts have been used.',
  },
  sendTimezone: {
    type: 'string',
    env: 'TZ',
    default: 'Asia/Kolkata',
    group: 'send',
    label: 'Sending timezone',
    help: 'Quiet hours and the hourly/daily rate buckets are measured in this zone, so they mean the same thing on a VPS in IST and on a serverless host running UTC.',
  },

  // ─── Bounce handling (phase 8) ─────────────────────────────────────────────
  // SMTP has no webhooks, so the only report of a failure after the server
  // accepted the mail is the bounce it mails back. The poller reads the sending
  // mailbox over IMAP; see docs/DELIVERABILITY.md.
  bouncePollEnabled: {
    type: 'bool',
    env: 'BOUNCE_POLL_ENABLED',
    default: 'false', // fail safe: nothing reads a mailbox until it is asked to
    group: 'bounce',
    label: 'Poll the mailbox for bounces',
    help: 'Off means the runners skip the bounce pass entirely. Turn it on once the IMAP details below are right.',
  },
  imapHost: {
    type: 'string',
    env: 'IMAP_HOST',
    default: '',
    group: 'bounce',
    label: 'IMAP host',
    help: 'Usually the same server as SMTP.',
  },
  imapPort: { type: 'int', min: 1, max: 65535, env: 'IMAP_PORT', default: '993', group: 'bounce', label: 'IMAP port' },
  imapSecure: {
    type: 'bool',
    env: 'IMAP_SECURE',
    default: 'true', // implicit TLS on 993 is the normal case, and the safe one
    group: 'bounce',
    label: 'Implicit TLS (port 993)',
    help: 'Off means STARTTLS on port 143. Leave it on unless the host only offers 143.',
  },
  imapUser: {
    type: 'string',
    env: 'IMAP_USER',
    default: '',
    group: 'bounce',
    label: 'IMAP username',
    help: 'The mailbox the bounces arrive in — normally the same account the campaigns are sent from.',
  },
  imapPassword: {
    type: 'string',
    env: 'IMAP_PASSWORD',
    default: '',
    secret: true,
    group: 'bounce',
    label: 'IMAP password',
  },
  imapMailbox: {
    type: 'string',
    env: 'IMAP_MAILBOX',
    default: 'INBOX',
    group: 'bounce',
    label: 'Folder to read',
    help: 'INBOX, or a folder a server-side rule files bounce reports into.',
  },
  imapProcessedFolder: {
    type: 'string',
    env: 'IMAP_PROCESSED_FOLDER',
    default: '',
    group: 'bounce',
    label: 'Move processed bounces to',
    help: 'Optional folder name. Blank leaves every message where it is — the UID cursor is what stops a message being read twice, so moving is tidiness, not correctness.',
  },
  bounceSoftThreshold: {
    type: 'int', min: 1, max: 100,
    env: 'BOUNCE_SOFT_THRESHOLD',
    default: '4',
    group: 'bounce',
    label: 'Soft bounces before suppressing',
    help: 'A 4.x.x bounce is temporary — a full mailbox, a greylisting server. Suppressing on the first one throws away good addresses; this many inside the window below is treated as a real failure.',
  },
  bounceSoftWindowDays: {
    type: 'int', min: 1, max: 365,
    env: 'BOUNCE_SOFT_WINDOW_DAYS',
    default: '14',
    group: 'bounce',
    label: 'Soft-bounce window (days)',
    help: 'Older soft bounces stop counting, so an address that failed during one bad week is not suppressed a year later.',
  },
  bounceMaxPerRun: {
    type: 'int', min: 1, max: 5000,
    env: 'BOUNCE_MAX_PER_RUN',
    default: '200',
    group: 'bounce',
    label: 'Messages per poll',
    help: 'Bounds one pass so a serverless invocation finishes inside its time budget. The cursor means the rest are read on the next run.',
  },

  // ─── Organisation / email branding ─────────────────────────────────────────
  orgName: { type: 'string', default: 'Kumarinfotech', group: 'org', label: 'Organisation name' },
  orgAddress: {
    type: 'string',
    default: '',
    group: 'org',
    label: 'Postal address',
    help: 'Shown in the email footer. A physical address is expected by bulk-sender guidelines.',
  },
  orgContactEmail: { type: 'string', default: '', group: 'org', label: 'Contact email' },
  orgContactPhone: { type: 'string', default: '', group: 'org', label: 'Contact phone' },
  orgLogoUrl: { type: 'string', default: '', group: 'org', label: 'Logo URL' },
  emailFooter: { type: 'string', default: '', group: 'org', label: 'Extra footer text' },

  // ─── Auth ──────────────────────────────────────────────────────────────────
  authMaxFailedAttempts: {
    type: 'int', min: 1, max: 100,
    default: '5',
    group: 'auth',
    label: 'Failed sign-ins before lockout',
  },
  authLockoutMinutes: { type: 'int', min: 1, max: 1440, default: '15', group: 'auth', label: 'Lockout duration (minutes)' },
} as const satisfies Record<string, SettingSpec>

export type SettingKey = keyof typeof SETTING_SPECS

type ValueOf<T extends SettingType> = T extends 'int'
  ? number
  : T extends 'bool'
    ? boolean
    : T extends 'csv'
      ? string[]
      : string

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

const TTL_MS = 60_000 // backstop refresh; writes invalidate immediately

let cache: Record<string, string> | null = null
let loadedAt = 0
// One shared in-flight load so a burst of reads causes a single DB query
// rather than a cache stampede.
let inflight: Promise<Record<string, string>> | null = null

async function loadFromDb(): Promise<Record<string, string>> {
  const rows = await prisma.setting.findMany({ select: { key: true, value: true } })
  const map: Record<string, string> = {}
  for (const row of rows) map[row.key] = row.value
  cache = map
  loadedAt = Date.now()
  return map
}

async function getMap(): Promise<Record<string, string>> {
  if (cache && Date.now() - loadedAt < TTL_MS) return cache
  if (inflight) return inflight
  inflight = loadFromDb()
    .catch((err) => {
      // A settings read must never take the app down: fall back to env/defaults.
      console.error('[settings] DB read failed, using env + defaults:', err)
      return cache ?? {}
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** Drop the cache. Call after any write. */
export function invalidateSettings(): void {
  cache = null
  loadedAt = 0
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function parse(type: SettingType, raw: string): string | number | boolean | string[] {
  switch (type) {
    case 'int': {
      const n = Number.parseInt(raw, 10)
      return Number.isFinite(n) ? n : 0
    }
    case 'bool':
      return ['1', 'true', 'yes', 'y', 'on'].includes(raw.trim().toLowerCase())
    case 'csv':
      return raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    default:
      return raw
  }
}

/** Resolve a key's raw string without touching the DB cache. */
function resolveRaw(key: SettingKey, dbValue: string | undefined): string {
  if (dbValue !== undefined && dbValue.trim() !== '') return dbValue
  const spec = SETTING_SPECS[key] as SettingSpec
  if (spec.env) {
    const fromEnv = process.env[spec.env]
    if (fromEnv !== undefined && fromEnv.trim() !== '') return fromEnv
  }
  return spec.default
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Read one setting, typed by its spec.
 *
 *   const delay = await getSetting('sendDelayMs')   // number
 *   const test  = await getSetting('sendTestMode')  // boolean
 */
export async function getSetting<K extends SettingKey>(
  key: K
): Promise<ValueOf<(typeof SETTING_SPECS)[K]['type']>> {
  const map = await getMap()
  const spec = SETTING_SPECS[key] as SettingSpec
  return parse(spec.type, resolveRaw(key, map[key])) as ValueOf<(typeof SETTING_SPECS)[K]['type']>
}

/** Every setting as raw resolved strings — for the admin settings form. */
export async function getAllSettingsRaw(): Promise<Record<SettingKey, string>> {
  const map = await getMap()
  const out = {} as Record<SettingKey, string>
  for (const key of Object.keys(SETTING_SPECS) as SettingKey[]) {
    out[key] = resolveRaw(key, map[key])
  }
  return out
}

/** Write settings and invalidate the cache. Unknown keys are rejected. */
export async function updateSettings(
  entries: Partial<Record<SettingKey, string>>,
  updatedById?: string
): Promise<void> {
  const keys = Object.keys(entries) as SettingKey[]
  for (const key of keys) {
    if (!(key in SETTING_SPECS)) throw new Error(`[settings] unknown key: ${key}`)
  }

  await prisma.$transaction(
    keys.map((key) => {
      const value = entries[key] ?? ''
      return prisma.setting.upsert({
        where: { key },
        create: { key, value, updatedById: updatedById ?? null },
        update: { value, updatedById: updatedById ?? null },
      })
    })
  )

  invalidateSettings()
}

// ---------------------------------------------------------------------------
// Admin settings screen / API view
// ---------------------------------------------------------------------------

export interface SettingFieldView {
  key: SettingKey
  type: SettingType
  label: string
  help?: string
  secret: boolean
  /** Current effective value. Always '' for a secret — it never leaves the server. */
  value: string
  /** Secrets only: whether a value exists, so the UI can show "saved". */
  isSet: boolean
  /** Hardcoded fallback, shown as a hint. Never set for a secret. */
  defaultValue?: string
  min?: number
  max?: number
}

export interface SettingGroupView {
  group: SettingGroup
  label: string
  fields: SettingFieldView[]
}

/**
 * Everything the settings screen needs, grouped and ordered as declared in
 * SETTING_SPECS, with secrets masked. This is the ONLY path settings values
 * take to the client — the page and GET /api/settings both use it.
 */
export async function getSettingsView(): Promise<SettingGroupView[]> {
  const raw = await getAllSettingsRaw()
  const groups = new Map<SettingGroup, SettingGroupView>()

  for (const key of Object.keys(SETTING_SPECS) as SettingKey[]) {
    const spec = SETTING_SPECS[key] as SettingSpec
    let group = groups.get(spec.group)
    if (!group) {
      group = { group: spec.group, label: SETTING_GROUP_LABELS[spec.group], fields: [] }
      groups.set(spec.group, group)
    }
    const secret = Boolean(spec.secret)
    group.fields.push({
      key,
      type: spec.type,
      label: spec.label,
      help: spec.help,
      secret,
      value: secret ? '' : raw[key],
      isSet: secret ? raw[key] !== '' : false,
      defaultValue: secret ? undefined : spec.default || undefined,
      min: spec.min,
      max: spec.max,
    })
  }

  return [...groups.values()]
}

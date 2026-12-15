// lib/whatsapp/client.ts — the only code that talks to Meta.
//
// Mirrors lib/sending/smtp.ts in shape: config out of the Settings layer, a
// "is this usable?" assertion that runs before any network call, and one error
// type that the dispatcher can classify. Everything that needs the Graph API
// goes through here, so there is one place where the version, the timeout, the
// token and the error vocabulary are decided.
//
// ---------------------------------------------------------------------------
// What this API is, in the terms this app cares about
// ---------------------------------------------------------------------------
// A marketing message is NOT free text. It is:
//
//   POST /{version}/{phone_number_id}/messages
//   { messaging_product: "whatsapp", to: "919876543210",
//     type: "template",
//     template: { name, language: { code },
//                 components: [{ type: "body",
//                                parameters: [{ type: "text", text: "…" }] }] } }
//
// The template must already be APPROVED, and the parameters are POSITIONAL —
// {{1}}, {{2}} — with no names and no defaults. Meta answers with a `wamid`,
// which is the only handle there will ever be on that message; delivery is
// reported later over the webhook. So "sent" here means "Meta accepted it",
// exactly as "sent" over SMTP means "the relay accepted it", and the real
// delivery state arrives separately.
//
// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------
// Meta answers a failure with { error: { code, error_subcode, message,
// error_data: { details } } }. The CODE is what a retry decision must be made
// on, never the message text — the text is localised, reworded between versions
// and occasionally just prose. WhatsAppApiError therefore carries the code, the
// subcode and the HTTP status, and classify() in the dispatcher reads those.

import { getSetting } from '@/lib/settings'
import { toWhatsAppNumber } from '@/lib/whatsapp/phone'

export interface WaConfig {
  enabled: boolean
  apiVersion: string
  phoneNumberId: string
  businessAccountId: string
  accessToken: string
  appSecret: string
  verifyToken: string
  defaultCountryCode: string
}

/** Thrown before any network call when the Settings are incomplete. */
export class WaNotConfiguredError extends Error {
  constructor(public readonly missing: string[]) {
    super(`WhatsApp is not configured — missing: ${missing.join(', ')}. Set it under Settings → WhatsApp Cloud API.`)
    this.name = 'WaNotConfiguredError'
  }
}

/** A non-2xx answer from the Graph API, with Meta's own error fields kept intact. */
export class WhatsAppApiError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly code: number | null,
    public readonly subcode: number | null,
    public readonly details: string | null,
    public readonly type: string | null
  ) {
    super(message)
    this.name = 'WhatsAppApiError'
  }

  /** One line for a log or an error column. */
  describe(): string {
    const bits = [this.message]
    if (this.code !== null) bits.push(`code ${this.code}${this.subcode ? `/${this.subcode}` : ''}`)
    if (this.details) bits.push(this.details)
    return `${bits.join(' — ')} (HTTP ${this.httpStatus})`
  }
}

export async function getWaConfig(): Promise<WaConfig> {
  const [enabled, apiVersion, phoneNumberId, businessAccountId, accessToken, appSecret, verifyToken, defaultCountryCode] =
    await Promise.all([
      getSetting('waEnabled'),
      getSetting('waApiVersion'),
      getSetting('waPhoneNumberId'),
      getSetting('waBusinessAccountId'),
      getSetting('waAccessToken'),
      getSetting('waAppSecret'),
      getSetting('waWebhookVerifyToken'),
      getSetting('waDefaultCountryCode'),
    ])

  return {
    enabled,
    // A version without the "v" is the commonest paste error and produces a
    // 404 whose message says nothing useful.
    apiVersion: /^v/.test(apiVersion.trim()) ? apiVersion.trim() : `v${apiVersion.trim()}`,
    phoneNumberId: phoneNumberId.trim(),
    businessAccountId: businessAccountId.trim(),
    accessToken: accessToken.trim(),
    appSecret: appSecret.trim(),
    verifyToken: verifyToken.trim(),
    defaultCountryCode: defaultCountryCode.replace(/\D/g, ''),
  }
}

/** Enough to SEND: a phone number id and a token. */
export function assertSendable(config: WaConfig): void {
  const missing: string[] = []
  if (!config.enabled) missing.push('WhatsApp is switched off')
  if (!config.phoneNumberId) missing.push('phone number ID')
  if (!config.accessToken) missing.push('access token')
  if (missing.length > 0) throw new WaNotConfiguredError(missing)
}

/** Enough to manage TEMPLATES: the WABA id, which the phone number id is not. */
export function assertTemplatesUsable(config: WaConfig): void {
  const missing: string[] = []
  if (!config.businessAccountId) missing.push('WhatsApp Business Account ID')
  if (!config.accessToken) missing.push('access token')
  if (missing.length > 0) throw new WaNotConfiguredError(missing)
}

// ---------------------------------------------------------------------------
// The HTTP layer
// ---------------------------------------------------------------------------

/**
 * Long enough for a slow round trip, short enough that a hung socket cannot
 * hold a claimed message past the 10-minute stale-claim window.
 */
const TIMEOUT_MS = 30_000

const GRAPH_HOST = 'https://graph.facebook.com'

interface GraphErrorBody {
  error?: {
    message?: string
    type?: string
    code?: number
    error_subcode?: number
    error_data?: { details?: string }
  }
}

async function graph<T>(
  config: WaConfig,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
  query?: Record<string, string>
): Promise<T> {
  const url = new URL(`${GRAPH_HOST}/${config.apiVersion}/${path}`)
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v)

  // AbortSignal.timeout rather than a manual race: it aborts the socket too,
  // instead of leaving it open behind a resolved promise.
  let res: Response
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // Never cached: these are sends and live reads, and a cached POST answer
      // would be a phantom second message.
      cache: 'no-store',
    })
  } catch (err) {
    // A transport failure (DNS, TLS, timeout) is retryable, and is reported as
    // HTTP 0 so classify() can tell it from a refusal by Meta.
    const reason = err instanceof Error ? err.message : String(err)
    throw new WhatsAppApiError(`could not reach the WhatsApp API: ${reason}`, 0, null, null, null, 'transport')
  }

  const text = await res.text()
  let parsed: unknown = null
  try {
    parsed = text === '' ? null : JSON.parse(text)
  } catch {
    // Meta occasionally answers HTML from a proxy. Keep a short excerpt: the
    // whole page in an error column is noise.
    if (!res.ok) {
      throw new WhatsAppApiError(`unreadable answer from the WhatsApp API: ${text.slice(0, 200)}`, res.status, null, null, null, null)
    }
  }

  if (!res.ok) {
    const e = (parsed as GraphErrorBody | null)?.error
    throw new WhatsAppApiError(
      e?.message ?? `the WhatsApp API refused the request (HTTP ${res.status})`,
      res.status,
      e?.code ?? null,
      e?.error_subcode ?? null,
      e?.error_data?.details ?? null,
      e?.type ?? null
    )
  }

  return parsed as T
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/** A positional parameter, in the shapes this app actually produces. */
export type WaParameter =
  | { type: 'text'; text: string }
  | { type: 'image'; image: { link: string } }
  | { type: 'document'; document: { link: string; filename?: string } }
  | { type: 'video'; video: { link: string } }

export interface WaComponent {
  type: 'header' | 'body' | 'button'
  /** Buttons only: 'url' or 'quick_reply'. */
  sub_type?: 'url' | 'quick_reply'
  /** Buttons only: which button, zero-based. */
  index?: string
  parameters: WaParameter[]
}

export interface SendTemplateInput {
  /** E.164, with the plus. Converted to Meta's wire format here. */
  to: string
  templateName: string
  languageCode: string
  components: WaComponent[]
}

export interface SendTemplateResult {
  /** Meta's id for this message — the webhook's only handle on it. */
  wamid: string
  /** What Meta thinks the recipient's number is, after its own normalisation. */
  waId: string | null
}

interface SendResponse {
  messages?: { id: string; message_status?: string }[]
  contacts?: { input: string; wa_id: string }[]
}

/**
 * Send one approved template message.
 *
 * Returns as soon as Meta has accepted it. Delivery, reading and failure all
 * arrive later over the webhook, keyed on the returned wamid — which is why
 * the caller must persist that id before anything else.
 */
export async function sendTemplateMessage(config: WaConfig, input: SendTemplateInput): Promise<SendTemplateResult> {
  assertSendable(config)

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toWhatsAppNumber(input.to),
    type: 'template',
    template: {
      name: input.templateName,
      language: { code: input.languageCode },
      // Omitted entirely when the template takes no parameters: an empty array
      // is rejected as a malformed component list.
      ...(input.components.length > 0 ? { components: input.components } : {}),
    },
  }

  const res = await graph<SendResponse>(config, 'POST', `${config.phoneNumberId}/messages`, payload)
  const wamid = res.messages?.[0]?.id
  if (!wamid) {
    // A 200 with no message id has never been observed, but treating it as a
    // success would mean a row that can never be reconciled by the webhook.
    throw new WhatsAppApiError('the WhatsApp API accepted the send but returned no message id', 200, null, null, null, null)
  }
  return { wamid, waId: res.contacts?.[0]?.wa_id ?? null }
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export interface MetaTemplateComponent {
  type: string
  format?: string
  text?: string
  buttons?: { type: string; text?: string; url?: string; phone_number?: string }[]
  example?: Record<string, unknown>
}

export interface MetaTemplate {
  id: string
  name: string
  language: string
  status: string
  category: string
  components?: MetaTemplateComponent[]
  rejected_reason?: string
  quality_score?: { score?: string }
}

interface TemplateListResponse {
  data?: MetaTemplate[]
  paging?: { cursors?: { after?: string }; next?: string }
}

/**
 * Every template on the WABA, following Meta's cursor pagination.
 *
 * Bounded by MAX_PAGES rather than trusting `paging.next` to end: a loop that
 * depends on a remote service terminating is a loop that one day will not.
 */
export async function listTemplates(config: WaConfig): Promise<MetaTemplate[]> {
  assertTemplatesUsable(config)

  const MAX_PAGES = 40
  const PAGE_SIZE = 100
  const out: MetaTemplate[] = []
  let after: string | undefined

  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await graph<TemplateListResponse>(config, 'GET', `${config.businessAccountId}/message_templates`, undefined, {
      limit: String(PAGE_SIZE),
      fields: 'id,name,language,status,category,components,rejected_reason,quality_score',
      ...(after ? { after } : {}),
    })
    const batch = res.data ?? []
    out.push(...batch)
    after = res.paging?.cursors?.after
    if (!after || batch.length < PAGE_SIZE) break
  }

  return out
}

export interface CreateTemplateInput {
  name: string
  language: string
  category: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION'
  components: MetaTemplateComponent[]
}

export interface CreateTemplateResult {
  id: string
  status: string
  category: string
}

/**
 * Submit a new template for approval.
 *
 * Review is Meta's, takes minutes to a day, and the answer arrives only by
 * polling (or a webhook subscription this app does not take). So the row this
 * creates is PENDING and a sync is what moves it on — nothing here pretends to
 * know whether it was approved.
 */
export async function createTemplate(config: WaConfig, input: CreateTemplateInput): Promise<CreateTemplateResult> {
  assertTemplatesUsable(config)
  return graph<CreateTemplateResult>(config, 'POST', `${config.businessAccountId}/message_templates`, {
    name: input.name,
    language: input.language,
    category: input.category,
    components: input.components,
  })
}

/** Delete a template at Meta. By name: Meta deletes every language of it. */
export async function deleteTemplate(config: WaConfig, name: string): Promise<void> {
  assertTemplatesUsable(config)
  await graph<{ success?: boolean }>(config, 'DELETE', `${config.businessAccountId}/message_templates`, undefined, { name })
}

// ---------------------------------------------------------------------------
// The sending number itself
// ---------------------------------------------------------------------------

export interface PhoneNumberInfo {
  id: string
  displayPhoneNumber: string | null
  verifiedName: string | null
  qualityRating: string | null
  /** Meta's own throughput tier, e.g. "TIER_1K". */
  messagingLimitTier: string | null
}

/**
 * Who we are sending as, and how healthy that number is.
 *
 * This is the one call that proves the credentials end to end without sending
 * anything, so it is what the Settings screen's "Check connection" uses.
 */
export async function getPhoneNumberInfo(config: WaConfig): Promise<PhoneNumberInfo> {
  assertSendable(config)
  const res = await graph<{
    id: string
    display_phone_number?: string
    verified_name?: string
    quality_rating?: string
    messaging_limit_tier?: string
  }>(config, 'GET', config.phoneNumberId, undefined, {
    fields: 'id,display_phone_number,verified_name,quality_rating,messaging_limit_tier',
  })

  return {
    id: res.id,
    displayPhoneNumber: res.display_phone_number ?? null,
    verifiedName: res.verified_name ?? null,
    qualityRating: res.quality_rating ?? null,
    messagingLimitTier: res.messaging_limit_tier ?? null,
  }
}

/** One readable line for any error this module can produce. */
export function describeWaError(err: unknown): string {
  if (err instanceof WhatsAppApiError) return err.describe()
  if (err instanceof WaNotConfiguredError) return err.message
  if (err instanceof Error) return err.message
  return String(err)
}

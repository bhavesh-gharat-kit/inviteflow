// lib/whatsapp/phone.ts — free-text phone numbers → E.164, or nothing.
//
// This is the WhatsApp equivalent of normaliseEmail(): one function, called on
// every write, whose output is the only form the sender will touch. It exists
// because the real prospect list holds phone numbers as humans and spreadsheets
// produce them:
//
//   9876543210            bare national mobile
//   098765 43210          with the Indian trunk prefix
//   +91 98765-43210       already international
//   0091-9876543210       the 00 international prefix
//   91 98765 43210        country code, no plus
//   (0120) 4567890        a landline with an STD code in brackets
//   9876543210 / 9123456789   two numbers in one cell
//
// The Cloud API will not guess. It takes an E.164 number, and a wrong one is
// either a hard error or — worse — a real stranger receiving a marketing
// message. So the rule here is deliberately conservative: anything that cannot
// be read with confidence returns null, which makes the contact unreachable on
// WhatsApp in exactly the way a missing email makes it unmailable. A silent
// wrong guess is the one outcome worth avoiding.
//
// NOT libphonenumber: pulling in a 300 KB metadata library to serve one country
// with a known mobile shape is not a trade this project needs. The country
// rules it does encode are listed in COUNTRY_RULES below, and an unknown
// country falls back to a plain length check.

/** E.164: a maximum of 15 digits including the country code, and at least 8. */
const MAX_DIGITS = 15
const MIN_DIGITS = 8

export interface NormaliseOptions {
  /** Digits only, no plus. Applied to a number that carries no country code. */
  defaultCountryCode?: string
}

/**
 * Per-country sanity checks for the national part, used ONLY to reject
 * nonsense. India is here because it is the list this app actually sends to:
 * every mobile is exactly 10 digits and starts 6–9, so "+91 1234567890" is
 * not a number that could ring, and sending to it wastes a message and a
 * little of the sender's reputation.
 */
const COUNTRY_RULES: Record<string, { nationalLength: number[]; mobileStart?: RegExp }> = {
  // India
  '91': { nationalLength: [10], mobileStart: /^[6-9]/ },
  // USA / Canada — NANP: 10 digits, area and exchange codes start 2–9.
  '1': { nationalLength: [10], mobileStart: /^[2-9]/ },
  // United Arab Emirates (5xxxxxxxx mobile, 9 digits) — common in this list.
  '971': { nationalLength: [9] },
  // United Kingdom: 10 digits for a mobile (7xxxxxxxxx), 9 or 10 for landlines.
  '44': { nationalLength: [9, 10] },
}

/** Country codes we know, longest first, so "91" never shadows "911". */
const KNOWN_CODES = Object.keys(COUNTRY_RULES).sort((a, b) => b.length - a.length)

/**
 * Normalise one phone number to E.164 ("+919876543210"), or null.
 *
 * Returns null — rather than a best guess — for anything ambiguous: an empty
 * value, a number too short or too long to be real, a national number when no
 * default country code is configured, or a national part that country's
 * numbering plan does not allow.
 */
export function normalisePhone(raw: string | null | undefined, options: NormaliseOptions = {}): string | null {
  if (!raw) return null

  // Several numbers in one cell ("9876543210 / 9123456789", "98765 43210, 912…")
  // — take the first and ignore the rest. Picking the first is arbitrary, but it
  // is at least consistent, and the original string is kept in `contacts.phone`
  // for anyone who needs to look.
  const firstOnly = raw.split(/[\/;,]|\s{2,}|\bor\b/i)[0] ?? raw

  // An extension ("...x 204", "ext 204") is not part of the number and cannot
  // be dialled by WhatsApp at all.
  const withoutExtension = firstOnly.replace(/\b(?:ext|extn|x)\.?\s*\d+\s*$/i, '')

  const hasPlus = /^\s*\+/.test(withoutExtension)
  let digits = withoutExtension.replace(/\D/g, '')
  if (digits === '') return null

  let international = hasPlus

  // "00" / "011" international access prefixes mean the same thing as a plus.
  if (!international && digits.startsWith('00')) {
    digits = digits.replace(/^0+/, '')
    international = true
  }

  if (!international) {
    // A leading zero is a national trunk prefix (India, UK, most of Europe),
    // never part of an E.164 number.
    const hadTrunkZero = digits.startsWith('0')
    if (hadTrunkZero) digits = digits.replace(/^0+/, '')
    if (digits === '') return null

    const cc = (options.defaultCountryCode ?? '').replace(/\D/g, '')

    // Already carries its country code, written without the plus. Only accepted
    // when the remainder is a length that country actually uses — otherwise
    // "919876543210" and a 12-digit landline string are indistinguishable.
    const matched = !hadTrunkZero ? matchKnownCode(digits) : null
    if (matched) {
      international = true
    } else if (cc !== '') {
      digits = cc + digits
      international = true
    } else {
      // No country code anywhere, and none configured. Refuse rather than
      // inventing one: an Indian mobile and a US number are both 10 digits.
      return null
    }
  }

  if (digits.length < MIN_DIGITS || digits.length > MAX_DIGITS) return null
  // A country code never starts with zero, so a leading zero at this point
  // means the parse above went wrong.
  if (digits.startsWith('0')) return null

  if (!passesCountryRule(digits)) return null

  return `+${digits}`
}

/** Does `digits` begin with a known country code AND a valid national part? */
function matchKnownCode(digits: string): string | null {
  for (const code of KNOWN_CODES) {
    if (!digits.startsWith(code)) continue
    const rule = COUNTRY_RULES[code]
    const national = digits.slice(code.length)
    if (!rule.nationalLength.includes(national.length)) continue
    if (rule.mobileStart && !rule.mobileStart.test(national)) continue
    return code
  }
  return null
}

/**
 * For a country we have a rule for, reject a national part that plan does not
 * allow. An unknown country code is accepted on length alone — being wrong
 * about Vietnam's numbering plan is not a reason to refuse a number someone
 * typed deliberately.
 */
function passesCountryRule(digits: string): boolean {
  for (const code of KNOWN_CODES) {
    if (!digits.startsWith(code)) continue
    const rule = COUNTRY_RULES[code]
    const national = digits.slice(code.length)
    if (!rule.nationalLength.includes(national.length)) return false
    if (rule.mobileStart && !rule.mobileStart.test(national)) return false
    return true
  }
  return true
}

/**
 * The form the Cloud API's `to` field takes: digits only, no plus.
 *
 * Meta accepts both, but its own webhooks and `wa_id` values are plus-less, so
 * this keeps what we send and what comes back in the same shape.
 */
export function toWhatsAppNumber(e164: string): string {
  return e164.replace(/^\+/, '')
}

/** The inverse, for a `wa_id` or a webhook's `from` field. */
export function fromWhatsAppNumber(waId: string): string | null {
  const digits = waId.replace(/\D/g, '')
  if (digits.length < MIN_DIGITS || digits.length > MAX_DIGITS) return null
  return `+${digits}`
}

/** "+919876543210" → "+91 98765 43210". Display only; never stored. */
export function formatPhone(e164: string): string {
  const digits = e164.replace(/^\+/, '')
  for (const code of KNOWN_CODES) {
    if (!digits.startsWith(code)) continue
    const national = digits.slice(code.length)
    if (code === '91' && national.length === 10) return `+91 ${national.slice(0, 5)} ${national.slice(5)}`
    if (code === '1' && national.length === 10) return `+1 ${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`
    return `+${code} ${national}`
  }
  return `+${digits}`
}

/** Hide the middle of a number in logs and audit metadata. */
export function maskPhone(e164: string): string {
  const digits = e164.replace(/^\+/, '')
  if (digits.length <= 4) return `+${digits}`
  return `+${digits.slice(0, digits.length - 8 > 0 ? 2 : 1)}${'•'.repeat(Math.max(0, digits.length - 6))}${digits.slice(-4)}`
}

// lib/bounces/classify.ts — hard or soft, and why.
//
// This is the file to be paranoid in. The two mistakes are not symmetrical:
//
//   calling a soft bounce hard   → a reachable contact is suppressed forever,
//                                  silently, and nobody notices until someone
//                                  asks why that college stopped hearing from us
//   calling a hard bounce soft   → a few more mails go to a dead address, which
//                                  costs a little sender reputation
//
// So every rule below resolves ambiguity towards SOFT, and the classifier
// returns the reason for its decision so the UI (and the test output) can show
// its working rather than just a label.
//
// The two inputs that matter are the RFC 3463 enhanced status code (`5.1.1`)
// and the diagnostic text. The code alone is not enough: a 5.x.x class means
// "permanent", but plenty of permanent failures are nothing to do with the
// address being wrong — a full mailbox, a message over the size limit, a spam
// filter rejecting us. Suppressing on those throws away good addresses, and in
// the spam-filter case it would quietly delete the list precisely when
// deliverability is already going wrong.

import { BounceType } from '@prisma/client'

export interface Classification {
  type: BounceType
  /** One short sentence naming the rule that fired. Stored on the Bounce row. */
  reason: string
}

export interface ClassifyInput {
  /** RFC 3463 enhanced status, e.g. `5.1.1`. */
  statusCode?: string | null
  /** The bare SMTP reply code, e.g. 550. */
  smtpCode?: number | null
  /** DSN Action field: failed / delayed / delivered / relayed / expanded. */
  action?: string | null
  /** Diagnostic-Code, or whatever prose the report offered. */
  diagnostic?: string | null
}

/**
 * 5.x.x codes that are permanent but are NOT a statement that the address is
 * wrong. Treated as soft, so repetition is what suppresses them rather than a
 * single occurrence.
 *
 * The whole 5.7.x subclass is in here on purpose. "Policy rejection" means the
 * receiving server did not like *us* — our IP, our SPF/DKIM alignment, our
 * content. The address is fine. A list that auto-suppresses on 5.7.1 deletes
 * itself the first time a provider starts blocking the sending domain, which is
 * exactly the moment the addresses are still good and the sender is not.
 */
const PERMANENT_BUT_NOT_THE_ADDRESS = new Map<string, string>([
  ['5.2.2', 'mailbox full'],
  ['5.2.3', 'message too large for the mailbox'],
  ['5.2.4', 'mailing-list expansion problem'],
  ['5.3.1', 'mail system full'],
  ['5.3.4', 'message too big for the system'],
  ['5.4.5', 'rate or routing limit exceeded'],
  ['5.5.3', 'too many recipients'],
  ['5.6.x', 'message content or media rejected'],
  ['5.7.x', 'policy rejection — the receiving server refused us, not the address'],
])

/** Phrases that mean "temporary or about us", and override an otherwise hard code. */
const SOFT_PHRASES: [RegExp, string][] = [
  [/\b(mailbox|user) (is )?full\b/i, 'mailbox full'],
  [/\bover ?quota\b|\bquota (exceeded|limit)\b|\bexceeded (their |the )?quota\b/i, 'over quota'],
  [/\binsufficient (system )?storage\b|\bout of (disk )?space\b/i, 'out of storage'],
  [/\btry again later\b|\btry later\b|\bretry (later|timeout)\b/i, 'asked to retry later'],
  [/\btemporar(y|ily)\b|\bdeferred\b|\bgreylist/i, 'temporary failure'],
  [/\brate ?limit|\bthrottl|\btoo many (connections|messages|recipients)\b/i, 'rate limited'],
  [/\bservice (is )?unavailable\b|\bserver busy\b|\bresources? temporarily\b/i, 'service unavailable'],
  [/\b(connection|operation) timed out\b|\btimeout\b/i, 'connection problem'],
  [/\bspam\b|\bbulk mail\b|\bblacklist|\bblocklist|\bblocked\b|\bbanned\b|\breputation\b/i, 'blocked as spam — about the sender, not the address'],
  [/\bpolicy\b|\bdmarc\b|\bspf\b|\bdkim\b|\bnot authori[sz]ed\b/i, 'policy or authentication rejection'],
  [/\bvirus\b|\binfected\b|\battachment\b.*\b(reject|not allowed)\b/i, 'content rejected'],
  [/\bmessage (is )?too (large|big)\b|\bsize limit\b|\bexceeds? (the )?(maximum|size)\b/i, 'message too large'],
  [/\bmailbox (is )?(temporarily )?(unavailable|disabled|inactive|suspended)\b/i, 'mailbox unavailable right now'],
  [/\bcertificate\b|\btls\b.*\b(fail|error)\b/i, 'TLS problem'],
]

/** Phrases that mean "this address does not exist", and make a 5.x.x hard. */
const HARD_PHRASES: [RegExp, string][] = [
  [/\b(user|recipient|mailbox|address|account) (is )?unknown\b/i, 'recipient unknown'],
  [/\bunknown (user|recipient|mailbox|address|local part)\b/i, 'recipient unknown'],
  [/\bno such (user|recipient|mailbox|address|person)\b/i, 'no such recipient'],
  [/\b(does ?n[o']?t|doesn't|do not|cannot be) (exist|found)\b|\bnon-?existent\b/i, 'address does not exist'],
  [/\b(recipient|address|mailbox|user) (address )?(rejected|not found|not exist)\b/i, 'recipient rejected'],
  [/\binvalid (recipient|mailbox|address|user)\b/i, 'invalid recipient'],
  [/\b(address|mailbox|recipient|user) (not found|unavailable: not found)\b/i, 'address not found'],
  [/\bunrouteable address\b|\bunroutable\b/i, 'unrouteable address'],
  [/\bno mailbox (here )?by that name\b|\bno mailbox here\b/i, 'no such mailbox'],
  [/\baccount (has been |is )?(disabled|deleted|closed|terminated)\b/i, 'account closed'],
  [/\bRESOLVER\.ADR\.RecipNotFound\b|\bRESOLVER\.ADR\.ExRecipNotFound\b/i, 'Exchange: recipient not found'],
  [/\b5\.1\.1\b/, 'status 5.1.1 in the diagnostic text'],
  [/\brelay(ing)? (access )?denied\b|\bnot our customer\b/i, 'relay denied — not a local address'],
]

/** `5.1.1` → `{ cls: 5, subject: 1, detail: 1 }`; anything else → null. */
function parseStatus(code: string | null | undefined): { cls: number; subject: number; detail: number } | null {
  const m = /^([245])\.(\d{1,3})\.(\d{1,3})$/.exec((code ?? '').trim())
  if (!m) return null
  return { cls: Number(m[1]), subject: Number(m[2]), detail: Number(m[3]) }
}

function matchPhrase(list: [RegExp, string][], text: string): string | null {
  for (const [re, label] of list) if (re.test(text)) return label
  return null
}

/**
 * Decide what a reported failure is.
 *
 * Order of precedence, most trustworthy first:
 *   1. `Action: delayed` — the report itself says it has not given up. Soft.
 *   2. A 4.x.x enhanced status. Soft.
 *   3. A soft phrase in the diagnostic. Soft, even against a 5.x.x code —
 *      "552 5.2.2 mailbox full" is a full mailbox, not a dead address.
 *   4. A 5.x.x code in the not-the-address table. Soft.
 *   5. A 5.x.x code with a hard phrase, or 5.1.x (the "bad destination address"
 *      subclass). HARD — the only route to an immediate suppression.
 *   6. Anything else. Soft, and the reason says it was not conclusive.
 */
export function classifyBounce(input: ClassifyInput): Classification {
  const action = (input.action ?? '').trim().toLowerCase()
  const text = `${input.diagnostic ?? ''} ${input.statusCode ?? ''}`.trim()
  const status = parseStatus(input.statusCode)
  const smtp = input.smtpCode ?? null

  // 1. The report has not given up, so neither do we.
  if (action === 'delayed') {
    return { type: BounceType.SOFT, reason: 'the report says delayed, not failed' }
  }
  // A DSN can report success. Not a bounce at all.
  if (action === 'delivered' || action === 'relayed' || action === 'expanded') {
    return { type: BounceType.UNKNOWN, reason: `the report says "${action}", which is not a failure` }
  }

  // 2. Temporary by code.
  if (status?.cls === 4) {
    return { type: BounceType.SOFT, reason: `status ${input.statusCode} is a temporary (4.x.x) failure` }
  }
  if (!status && smtp !== null && smtp >= 400 && smtp < 500) {
    return { type: BounceType.SOFT, reason: `SMTP ${smtp} is a temporary failure` }
  }

  // 3. The text says temporary, or says the problem is us. Beats the code.
  const soft = matchPhrase(SOFT_PHRASES, text)
  if (soft) {
    return {
      type: BounceType.SOFT,
      reason: status?.cls === 5 ? `${input.statusCode} but the report says ${soft}` : soft,
    }
  }

  if (status?.cls === 5) {
    // 4. Permanent, but not a statement about the address.
    const exact = PERMANENT_BUT_NOT_THE_ADDRESS.get(`5.${status.subject}.${status.detail}`)
    const subclass = PERMANENT_BUT_NOT_THE_ADDRESS.get(`5.${status.subject}.x`)
    if (exact ?? subclass) {
      return { type: BounceType.SOFT, reason: `${input.statusCode} is ${exact ?? subclass}` }
    }

    // 5. The one path to a hard bounce.
    const hard = matchPhrase(HARD_PHRASES, text)
    if (hard) return { type: BounceType.HARD, reason: `${input.statusCode}: ${hard}` }
    // 5.1.x is RFC 3463's "bad destination address" subclass. 5.1.1 (no such
    // user) and 5.1.3 (bad syntax) are about the address itself; 5.1.0 is the
    // generic "other address status" and is left ambiguous on purpose.
    if (status.subject === 1 && status.detail !== 0) {
      return { type: BounceType.HARD, reason: `status ${input.statusCode} means the destination address is bad` }
    }
    // A bare 5.0.0 or 5.x.x with no usable text. Permanent, but the report never
    // said the address was wrong, so repetition has to make the case.
    return {
      type: BounceType.SOFT,
      reason: `${input.statusCode} is permanent but does not say the address is wrong — counted, not suppressed`,
    }
  }

  // No enhanced status at all: fall back to the bare SMTP code plus the text.
  if (smtp !== null && smtp >= 500) {
    const hard = matchPhrase(HARD_PHRASES, text)
    if (hard) return { type: BounceType.HARD, reason: `SMTP ${smtp}: ${hard}` }
    return { type: BounceType.SOFT, reason: `SMTP ${smtp} with no clear reason — counted, not suppressed` }
  }

  // 6. Nothing to go on.
  const hard = matchPhrase(HARD_PHRASES, text)
  if (hard) {
    // Prose alone, with no code anywhere, is not enough to suppress an address.
    return { type: BounceType.SOFT, reason: `no status code; the text suggests ${hard}, which is not enough on its own` }
  }
  return { type: BounceType.UNKNOWN, reason: 'no status code and no recognisable reason' }
}

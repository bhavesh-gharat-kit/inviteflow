// lib/sequences/decide.ts — the decision, as a pure function.
//
// Everything the evaluator knows about one enrolment is gathered into a Snapshot
// first, and this file turns that into exactly one of four outcomes. It touches
// no database and reads no clock, so the whole rulebook for "who gets emailed
// again" is unit-tested without a server (decide.test.ts).
//
// The order of the checks is part of the contract:
//
//   1. Reasons to never email this person again   → stop
//   2. The sequence has run its course            → stop
//   3. Not yet — the last mail is still queued or the gap has not elapsed → defer
//   4. This step's condition                      → skip, or send
//
// Stops come before everything, so a person who unsubscribed is never "deferred".

export type StopReason =
  | 'UNSUBSCRIBED'
  | 'SUPPRESSED'
  | 'BOUNCED'
  | 'DELIVERY_FAILED'
  | 'RSVP'
  | 'FINISHED'
  | 'MAX_FOLLOWUPS'
  | 'CONTACT_UNAVAILABLE'

export type Condition = 'ALWAYS' | 'NO_OPEN' | 'NO_CLICK' | 'NO_RSVP'

export type MessageState = 'PENDING' | 'CLAIMED' | 'SENT' | 'FAILED' | 'SKIPPED'

export interface Snapshot {
  now: Date
  /** Steps already dealt with, and follow-ups actually enqueued so far. */
  currentStep: number
  stepsEnqueued: number
  stepCount: number
  maxFollowUps: number
  /** The step about to run (position currentStep + 1), or null when there is none. */
  step: { offsetDays: number; condition: Condition } | null
  contact: { exists: boolean; archived: boolean; hasEmail: boolean }
  /** The global do-not-send list, collapsed to what matters here. */
  suppression: 'UNSUBSCRIBED' | 'BOUNCED' | 'OTHER' | null
  /** Has an event been resolved for this sequence at all? */
  hasEvent: boolean
  /** Did they answer the event (accepted / declined / waitlisted)? */
  answered: boolean
  /** The most recent follow-up Message this enrolment caused, if any. */
  lastFollowUp: { status: MessageState; sentAt: Date | null } | null
  /** Opens / clicks across the sequence's whole thread (source campaign + earlier follow-ups). */
  opened: boolean
  clicked: boolean
}

export type Decision =
  | { kind: 'stop'; reason: StopReason }
  | { kind: 'defer'; until: Date; why: 'in-flight' | 'offset' }
  | { kind: 'skip'; why: string }
  | { kind: 'send' }

/** How long to wait before looking again when the previous follow-up is still queued. */
export const IN_FLIGHT_RECHECK_MS = 5 * 60 * 1000
export const DAY_MS = 24 * 60 * 60 * 1000

export function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * DAY_MS)
}

export function decide(s: Snapshot): Decision {
  // ─── 1. never email this person again ───────────────────────────────────
  if (!s.contact.exists || s.contact.archived || !s.contact.hasEmail) return { kind: 'stop', reason: 'CONTACT_UNAVAILABLE' }
  if (s.suppression === 'UNSUBSCRIBED') return { kind: 'stop', reason: 'UNSUBSCRIBED' }
  if (s.suppression === 'BOUNCED') return { kind: 'stop', reason: 'BOUNCED' }
  if (s.suppression === 'OTHER') return { kind: 'stop', reason: 'SUPPRESSED' }
  if (s.answered) return { kind: 'stop', reason: 'RSVP' }
  // A follow-up that failed for good (permanent SMTP error, or out of retries)
  // says the address does not work. Sending the next one into the same hole is
  // how a mailbox gets flagged.
  if (s.lastFollowUp?.status === 'FAILED') return { kind: 'stop', reason: 'DELIVERY_FAILED' }

  // ─── 2. the sequence has run its course ─────────────────────────────────
  if (s.step === null || s.currentStep >= s.stepCount) return { kind: 'stop', reason: 'FINISHED' }
  if (s.stepsEnqueued >= s.maxFollowUps) return { kind: 'stop', reason: 'MAX_FOLLOWUPS' }

  // ─── 3. not yet ─────────────────────────────────────────────────────────
  // One follow-up in flight at a time. Without this, a throttle backlog of two
  // days would let step 2 queue up behind step 1 and arrive in the same hour.
  if (s.lastFollowUp && (s.lastFollowUp.status === 'PENDING' || s.lastFollowUp.status === 'CLAIMED')) {
    return { kind: 'defer', until: new Date(s.now.getTime() + IN_FLIGHT_RECHECK_MS), why: 'in-flight' }
  }
  // The offset counts from when the previous mail actually left, not from when it
  // was queued: a reminder due "3 days later" must not arrive 3 days after the
  // queue entry if the throttle held the original back for two.
  if (s.lastFollowUp?.status === 'SENT' && s.lastFollowUp.sentAt) {
    const due = addDays(s.lastFollowUp.sentAt, s.step.offsetDays)
    if (due.getTime() > s.now.getTime()) return { kind: 'defer', until: due, why: 'offset' }
  }

  // ─── 4. this step's condition ───────────────────────────────────────────
  switch (s.step.condition) {
    case 'ALWAYS':
      return { kind: 'send' }
    case 'NO_OPEN':
      return s.opened ? { kind: 'skip', why: 'opened an earlier mail' } : { kind: 'send' }
    case 'NO_CLICK':
      return s.clicked ? { kind: 'skip', why: 'clicked an earlier mail' } : { kind: 'send' }
    case 'NO_RSVP':
      // `answered` was handled above as a stop. What is left is "no event to
      // look at", and a reminder that cannot tell whether it is needed is not sent.
      return s.hasEvent ? { kind: 'send' } : { kind: 'skip', why: 'no event to check the response against' }
  }
}

/**
 * After a step has been enqueued or skipped, has the enrolment reached its end?
 * Evaluated in the same transaction as the advance, so an enrolment never sits
 * ACTIVE with nothing left to do.
 */
export function endAfterAdvance(args: { currentStep: number; stepCount: number; stepsEnqueued: number; maxFollowUps: number }): StopReason | null {
  if (args.currentStep >= args.stepCount) return 'FINISHED'
  if (args.stepsEnqueued >= args.maxFollowUps) return 'MAX_FOLLOWUPS'
  return null
}

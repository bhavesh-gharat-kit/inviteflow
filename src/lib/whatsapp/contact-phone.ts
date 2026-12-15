// lib/whatsapp/contact-phone.ts — keeping `contacts.phone_e164` true.
//
// The normalised number is DERIVED, so it has to be recomputed on every path
// that writes a phone: the contact form, the API, and the CSV/XLSX import. A
// derived column that is only maintained on some of its writers is worse than
// no column at all — the audience scan would silently skip contacts whose
// number was edited through whichever path was forgotten.
//
// Why a column and not a function call at send time: the audience scan has to
// ask "has this contact a usable number?" over tens of thousands of rows, and
// filtering on an indexed column is a query while normalising in JavaScript is
// a scan. The trade is one write-time computation against every read.
//
// This module exists so the country-code setting is read ONCE per import rather
// than once per row — 21,000 settings lookups behind a 60-second cache is still
// 21,000 function calls, and the import is the one place where that shows.

import { getSetting } from '@/lib/settings'
import { normalisePhone } from '@/lib/whatsapp/phone'

/** Digits only, no plus. '' means "no default", which refuses bare numbers. */
export async function defaultCountryCode(): Promise<string> {
  return (await getSetting('waDefaultCountryCode')).replace(/\D/g, '')
}

/**
 * The E.164 form of a contact's phone, or null.
 *
 * Takes the country code as an argument rather than reading it, so a caller
 * writing many rows resolves it once.
 */
export function contactPhoneE164(raw: string | null | undefined, countryCode: string): string | null {
  return normalisePhone(raw, { defaultCountryCode: countryCode })
}

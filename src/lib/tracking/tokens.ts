// lib/tracking/tokens.ts — unguessable ids for tracking and unsubscribe URLs.
//
// 24 bytes from the OS CSPRNG, base64url: 192 bits, 32 characters. Deliberately
// NOT an HMAC or hash of the address or message id — a token derived from the
// recipient can be recomputed or tested against a guess; a random one carries no
// information at all. The address is stored beside the token in the database and
// never appears in a URL.

import { randomBytes } from 'node:crypto'

export const TOKEN_BYTES = 24
export const TOKEN_LENGTH = 32

export function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url')
}

/** Short random id for a tracked link within one campaign. */
export function generateSlug(): string {
  return randomBytes(6).toString('base64url') // 8 chars
}

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{32}$/
const SLUG_SHAPE = /^[A-Za-z0-9_-]{8}$/

/** Cheap shape check so garbage never reaches the database. */
export function isTokenShape(value: string): boolean {
  return TOKEN_SHAPE.test(value)
}

export function isSlugShape(value: string): boolean {
  return SLUG_SHAPE.test(value)
}

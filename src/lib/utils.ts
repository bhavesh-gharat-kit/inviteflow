// lib/utils.ts — small shared helpers.

import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** Merge conditional class names, with later Tailwind utilities winning. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Read the client IP from the usual proxy headers.
 *
 * Accepts either a Web `Request` (API routes) or a plain header record, since
 * NextAuth's Credentials `authorize` receives headers as a plain object rather
 * than a `Headers` instance.
 */
export function getClientIp(
  source: Request | { headers?: Record<string, string | string[] | undefined> } | undefined
): string | null {
  if (!source) return null

  const pick = (key: string): string | undefined => {
    if (source instanceof Request) return source.headers.get(key) ?? undefined
    const v = source.headers?.[key]
    return Array.isArray(v) ? v[0] : v
  }

  const forwarded = pick('x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0].trim()
  const realIp = pick('x-real-ip')
  if (realIp) return realIp.trim()
  return null
}

/** Normalise an email for storage and comparison. */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase()
}

/** First value of a Next `searchParams` entry (which may be an array). */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

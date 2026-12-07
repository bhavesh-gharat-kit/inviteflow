// lib/callback-url.ts — where to send someone after they sign in.

/**
 * NextAuth puts an absolute URL in ?callbackUrl (http://host/campaigns), so a
 * same-origin absolute URL is accepted and reduced to its path. Anything on
 * another origin, a protocol-relative "//evil.com", or an unparsable value
 * falls back to the dashboard, so this is never an open redirect. A callback
 * back to /login is pointless, so that falls back too.
 */
export function safeCallbackPath(raw: string | null | undefined, origin: string): string {
  if (!raw) return '/dashboard'
  try {
    const url = new URL(raw, origin)
    if (url.origin !== origin) return '/dashboard'
    const path = `${url.pathname}${url.search}${url.hash}`
    return path === '/login' || path.startsWith('/login?') || path.startsWith('/login/') ? '/dashboard' : path
  } catch {
    return '/dashboard'
  }
}

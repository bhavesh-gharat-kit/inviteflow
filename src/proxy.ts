// proxy.ts  (Next 16 renamed the middleware convention to "proxy")
//
// Page-level gate. Runs on the edge runtime, so it can only read the JWT —
// no Prisma here. Every API route re-checks with requirePermission(); this
// layer just stops someone from opening a page they cannot use.

import { NextResponse } from 'next/server'
import { withAuth } from 'next-auth/middleware'

/** Paths only an ADMIN may open. */
const ADMIN_ONLY = ['/users', '/settings', '/audit-logs']

export default withAuth(
  function proxy(req) {
    const { pathname } = req.nextUrl
    const token = req.nextauth.token

    // Signed in already — no reason to see the login page.
    if (pathname === '/login' && token && !req.nextUrl.searchParams.has('expired')) {
      return NextResponse.redirect(new URL('/dashboard', req.url))
    }

    if (!token) return NextResponse.next()

    // An admin-created account starts on a temporary password and is pinned to
    // /change-password until it sets a real one.
    if (token.forcePasswordChange && pathname !== '/change-password') {
      return NextResponse.redirect(new URL('/change-password', req.url))
    }

    if (ADMIN_ONLY.some((p) => pathname.startsWith(p)) && token.role !== 'ADMIN') {
      return NextResponse.redirect(new URL('/forbidden', req.url))
    }

    return NextResponse.next()
  },
  {
    callbacks: {
      // Returning false sends the request to pages.signIn ('/login') with a
      // callbackUrl. /login itself is public so the redirect above can run.
      authorized: ({ req, token }) => req.nextUrl.pathname === '/login' || !!token,
    },
  }
)

export const config = {
  matcher: [
    '/login',
    '/change-password',
    '/dashboard/:path*',
    '/contacts/:path*',
    '/lists/:path*',
    '/import/:path*',
    '/suppression/:path*',
    '/templates/:path*',
    '/campaigns/:path*',
    '/send/:path*',
    '/setup/:path*',
    '/whatsapp/:path*',
    '/events/:path*',
    '/sequences/:path*',
    '/reports/:path*',
    '/users/:path*',
    '/settings/:path*',
    '/audit-logs/:path*',
  ],
}

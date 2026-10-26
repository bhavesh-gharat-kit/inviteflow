// lib/auth.ts
//
// NextAuth (credentials + JWT sessions). There is no OAuth and no adapter:
// accounts are created by an admin inside the app, never self-registered, so
// the only provider is email + password checked against a bcrypt hash.

import { type NextAuthOptions } from 'next-auth'
import CredentialsProvider from 'next-auth/providers/credentials'
import bcrypt from 'bcryptjs'
import { Prisma, UserStatus } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/settings'
import { getClientIp, normaliseEmail } from '@/lib/utils'

declare module 'next-auth' {
  interface Session {
    user: {
      id: string
      email: string
      name: string
      role: string
      forcePasswordChange: boolean
    }
  }
  interface User {
    id: string
    email: string
    name: string
    role: string
    forcePasswordChange: boolean
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    id?: string
    role?: string
    forcePasswordChange?: boolean
  }
}

// Error codes thrown from authorize(). NextAuth surfaces these to the client as
// the `?error=` query param / `result.error`, and LoginForm maps them to copy.
//
// Bad credentials deliberately return null (NextAuth's generic
// "CredentialsSignin") rather than a coded throw, so the response is identical
// whether or not the email maps to a real account — no user enumeration.
export const AUTH_ERRORS = {
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  ACCOUNT_DISABLED: 'ACCOUNT_DISABLED',
} as const

type AuthorizeRequest = {
  headers?: Record<string, string | string[] | undefined>
}

/** Best-effort audit write. Never allowed to break a sign-in. */
async function logAuth(
  action: string,
  userId: string | null,
  ip: string | null,
  meta?: Prisma.InputJsonObject
): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: { action, userId, ip, meta: meta ?? undefined },
    })
  } catch (err) {
    console.error('[auth] audit write failed:', err)
  }
}

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) return null

        const email = normaliseEmail(credentials.email)
        const ip = getClientIp(req as AuthorizeRequest)

        const user = await prisma.user.findUnique({ where: { email } })

        // Unknown email: same generic failure as a wrong password. Still run a
        // bcrypt compare against a dummy hash so the response time does not
        // reveal whether the account exists.
        if (!user) {
          await bcrypt.compare(credentials.password, '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv')
          await logAuth('user.login.failed', null, ip, { email, reason: 'unknown_email' })
          return null
        }

        if (user.status === UserStatus.INACTIVE) {
          await logAuth('user.login.blocked', user.id, ip, { reason: 'inactive' })
          throw new Error(AUTH_ERRORS.ACCOUNT_DISABLED)
        }

        // lockedUntil is the authoritative lockout check.
        if (user.lockedUntil && user.lockedUntil > new Date()) {
          await logAuth('user.login.blocked', user.id, ip, { reason: 'locked' })
          throw new Error(AUTH_ERRORS.ACCOUNT_LOCKED)
        }

        const ok = await bcrypt.compare(credentials.password, user.passwordHash)

        if (!ok) {
          const maxAttempts = await getSetting('authMaxFailedAttempts')
          const lockoutMinutes = await getSetting('authLockoutMinutes')
          const attempts = user.failedAttempts + 1
          const shouldLock = attempts >= maxAttempts

          await prisma.user.update({
            where: { id: user.id },
            data: {
              failedAttempts: shouldLock ? 0 : attempts,
              status: shouldLock ? UserStatus.LOCKED : user.status,
              lockedUntil: shouldLock ? new Date(Date.now() + lockoutMinutes * 60_000) : user.lockedUntil,
            },
          })

          await logAuth('user.login.failed', user.id, ip, { attempts, locked: shouldLock })

          if (shouldLock) throw new Error(AUTH_ERRORS.ACCOUNT_LOCKED)
          return null
        }

        // Success — clear the lockout counters.
        await prisma.user.update({
          where: { id: user.id },
          data: {
            failedAttempts: 0,
            lockedUntil: null,
            status: UserStatus.ACTIVE,
            lastLoginAt: new Date(),
          },
        })
        await logAuth('user.login', user.id, ip)

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          forcePasswordChange: user.forcePasswordChange,
        }
      },
    }),
  ],

  session: { strategy: 'jwt', maxAge: 8 * 60 * 60 },

  pages: { signIn: '/login' },

  callbacks: {
    async jwt({ token, user, trigger }) {
      if (user) {
        token.id = user.id
        token.role = user.role
        token.forcePasswordChange = user.forcePasswordChange
      }

      // After a password change the client calls useSession().update(), which
      // lands here — re-read the flags so the forced-change gate lifts without
      // making the user sign in again.
      if (trigger === 'update' && token.id) {
        const fresh = await prisma.user.findUnique({
          where: { id: token.id },
          select: { role: true, forcePasswordChange: true, name: true, status: true },
        })
        if (fresh) {
          token.role = fresh.role
          token.forcePasswordChange = fresh.forcePasswordChange
          token.name = fresh.name
        }
      }

      return token
    },

    async session({ session, token }) {
      session.user = {
        id: token.id ?? '',
        email: token.email ?? '',
        name: token.name ?? '',
        role: token.role ?? 'VIEWER',
        forcePasswordChange: token.forcePasswordChange ?? false,
      }
      return session
    },
  },
}

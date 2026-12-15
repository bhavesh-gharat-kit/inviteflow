// lib/rbac.ts
//
// The permission matrix, in one place.
//
// ADMIN / MANAGER / VIEWER all see the SAME screens — a VIEWER simply gets
// fewer buttons — so there is one dashboard route tree gated by permission,
// rather than a duplicated tree per role.
//
// Enforced in two places, always both:
//   1. middleware.ts  — keeps a role out of a page it may not open
//   2. every API route — requirePermission(); a UI-only check is not a check

import { getServerSession } from 'next-auth'
import { connection, NextResponse } from 'next/server'
import { UserRole, UserStatus } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export type Permission =
  | 'contacts.read'
  | 'contacts.write'
  | 'templates.read'
  | 'templates.write'
  | 'campaigns.read'
  | 'campaigns.write'
  | 'campaigns.send' // launch / pause / cancel a live send
  // WhatsApp is its own permission rather than reusing campaigns.*: it costs
  // money per message and a bad send burns the number's quality rating, so
  // "may edit email campaigns" and "may send on WhatsApp" are worth being able
  // to grant separately.
  | 'whatsapp.read'
  | 'whatsapp.write'
  | 'whatsapp.send'
  | 'events.read'
  | 'events.write'
  | 'responses.read'
  | 'users.manage'
  | 'settings.manage'
  | 'audit.read'

const VIEWER_PERMISSIONS: Permission[] = [
  'contacts.read',
  'templates.read',
  'campaigns.read',
  'whatsapp.read',
  'events.read',
  'responses.read',
]

const MANAGER_PERMISSIONS: Permission[] = [
  ...VIEWER_PERMISSIONS,
  'contacts.write',
  'templates.write',
  'campaigns.write',
  'campaigns.send',
  'whatsapp.write',
  'whatsapp.send',
  'events.write',
]

const ADMIN_PERMISSIONS: Permission[] = [
  ...MANAGER_PERMISSIONS,
  'users.manage',
  'settings.manage',
  'audit.read',
]

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  [UserRole.ADMIN]: ADMIN_PERMISSIONS,
  [UserRole.MANAGER]: MANAGER_PERMISSIONS,
  [UserRole.VIEWER]: VIEWER_PERMISSIONS,
}

/** Does this role hold this permission? Safe with an unknown/missing role. */
export function can(role: string | undefined | null, permission: Permission): boolean {
  if (!role) return false
  const perms = ROLE_PERMISSIONS[role as UserRole]
  return perms ? perms.includes(permission) : false
}

export const ROLE_LABELS: Record<UserRole, string> = {
  [UserRole.ADMIN]: 'Admin',
  [UserRole.MANAGER]: 'Manager',
  [UserRole.VIEWER]: 'Viewer',
}

// ---------------------------------------------------------------------------
// Server-side helpers
// ---------------------------------------------------------------------------

export interface SessionUser {
  id: string
  email: string
  name: string
  role: string
  forcePasswordChange: boolean
}

/**
 * The signed-in user, or null. Use in server components and route handlers.
 *
 * The JWT only proves who signed in. Role, name and status are re-read from the
 * database on every call, so an admin's demotion or deactivation takes effect
 * on the very next request rather than when the 8-hour token expires.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  // next-auth calls crypto.randomBytes before it touches cookies(), which Next
  // 16 rejects during prerender ("unstable value"). Mark the read request-time
  // first, so it never runs in the prerender pass.
  await connection()
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return null

  const fresh = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { email: true, name: true, role: true, status: true, forcePasswordChange: true },
  })
  if (!fresh || fresh.status === UserStatus.INACTIVE) return null

  return {
    id: session.user.id,
    email: fresh.email,
    name: fresh.name,
    role: fresh.role,
    forcePasswordChange: fresh.forcePasswordChange,
  }
}

export type Guard =
  | { ok: true; user: SessionUser }
  | { ok: false; response: NextResponse }

/**
 * Guard a route handler.
 *
 *   const guard = await requirePermission('campaigns.send')
 *   if (!guard.ok) return guard.response
 *   // guard.user is typed and authorised from here on
 */
export async function requirePermission(permission: Permission): Promise<Guard> {
  const user = await getSessionUser()

  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Not signed in' }, { status: 401 }),
    }
  }

  // A user who still owes a password change must not be able to drive the API.
  if (user.forcePasswordChange) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Password change required' }, { status: 403 }),
    }
  }

  if (!can(user.role, permission)) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 }),
    }
  }

  return { ok: true, user }
}

/** Signed-in only, no specific permission (e.g. the change-password endpoint). */
export async function requireUser(): Promise<Guard> {
  const user = await getSessionUser()
  if (!user) {
    return { ok: false, response: NextResponse.json({ error: 'Not signed in' }, { status: 401 }) }
  }
  return { ok: true, user }
}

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
import { NextResponse } from 'next/server'
import { UserRole } from '@prisma/client'
import { authOptions } from '@/lib/auth'

export type Permission =
  | 'contacts.read'
  | 'contacts.write'
  | 'templates.read'
  | 'templates.write'
  | 'campaigns.read'
  | 'campaigns.write'
  | 'campaigns.send' // launch / pause / cancel a live send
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
  'events.read',
  'responses.read',
]

const MANAGER_PERMISSIONS: Permission[] = [
  ...VIEWER_PERMISSIONS,
  'contacts.write',
  'templates.write',
  'campaigns.write',
  'campaigns.send',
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

/** The signed-in user, or null. Use in server components and route handlers. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return null
  return session.user as SessionUser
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

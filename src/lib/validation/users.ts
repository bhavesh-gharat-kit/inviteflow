// lib/validation/users.ts — shared by the user forms and their API routes.

import { z } from 'zod'

// Literal lists rather than Prisma's UserRole/UserStatus: this file is imported
// by client components, which must not pull in @prisma/client.
export const USER_ROLES = ['ADMIN', 'MANAGER', 'VIEWER'] as const
export const USER_STATUSES = ['ACTIVE', 'INACTIVE', 'LOCKED'] as const
export type UserRoleValue = (typeof USER_ROLES)[number]
export type UserStatusValue = (typeof USER_STATUSES)[number]

export const ROLE_OPTIONS: { value: UserRoleValue; label: string; help: string }[] = [
  { value: 'ADMIN', label: 'Admin', help: 'Everything, including users, settings and audit log' },
  { value: 'MANAGER', label: 'Manager', help: 'Contacts, templates, campaigns, events' },
  { value: 'VIEWER', label: 'Viewer', help: 'Read-only, plus exports' },
]

export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address')).pipe(z.string().max(190)),
  name: z.string().trim().min(1, 'Name is required').max(100, 'At most 100 characters'),
  role: z.enum(USER_ROLES),
})
export type CreateUserInput = z.infer<typeof createUserSchema>

export const updateUserSchema = createUserSchema.pick({ name: true, role: true })
export type UpdateUserInput = z.infer<typeof updateUserSchema>

export const USER_ACTIONS = ['deactivate', 'reactivate', 'unlock', 'reset-password'] as const
export const userActionSchema = z.object({ action: z.enum(USER_ACTIONS) })
export type UserAction = (typeof USER_ACTIONS)[number]

/** /users?q=&role=&status=&page= — bad values fall back rather than erroring. */
export const userListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  role: z.enum(USER_ROLES).optional().catch(undefined),
  status: z.enum(USER_STATUSES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
})
export type UserListQuery = z.infer<typeof userListQuerySchema>

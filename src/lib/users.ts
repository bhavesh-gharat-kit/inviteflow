// lib/users.ts — user-management logic behind /api/users/**.
//
// All the safety rules live here, server-side, so they hold no matter which
// route or UI calls them:
//   • an admin cannot deactivate, demote or delete their own account
//   • the last remaining ADMIN cannot be deactivated, demoted or deleted

import bcrypt from 'bcryptjs'
import { Prisma, UserRole, UserStatus } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { generateTempPassword } from '@/lib/passwords'
import { normaliseEmail } from '@/lib/utils'
import { describeMailError, sendMail } from '@/lib/sending/smtp'
import { credentialsEmail } from '@/lib/sending/system-emails'
import type { CreateUserInput, UpdateUserInput, UserListQuery } from '@/lib/validation/users'

export const USER_PAGE_SIZE = 20

/** A rule violation the caller should show as-is. */
export class UserError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409,
    message: string
  ) {
    super(message)
    this.name = 'UserError'
  }
}

// Never select passwordHash into anything that can reach a response.
const PUBLIC_USER = {
  id: true,
  email: true,
  name: true,
  role: true,
  status: true,
  forcePasswordChange: true,
  lockedUntil: true,
  lastLoginAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect

export type PublicUser = Prisma.UserGetPayload<{ select: typeof PUBLIC_USER }>

export interface EmailOutcome {
  emailSent: boolean
  emailError?: string
}

export async function listUsers(query: UserListQuery) {
  const where: Prisma.UserWhereInput = {}
  if (query.q) {
    where.OR = [{ name: { contains: query.q } }, { email: { contains: query.q } }]
  }
  if (query.role) where.role = query.role
  if (query.status) where.status = query.status

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: PUBLIC_USER,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * USER_PAGE_SIZE,
      take: USER_PAGE_SIZE,
    }),
  ])

  return { users, total, page: query.page, pageCount: Math.max(1, Math.ceil(total / USER_PAGE_SIZE)) }
}

/**
 * Lock every sign-in-capable ADMIN row for the rest of the transaction, then
 * refuse if `target` is the only one. The row lock serialises two admins
 * demoting each other at the same moment.
 */
async function assertNotLastAdmin(tx: Prisma.TransactionClient, target: { id: string; role: UserRole; status: UserStatus }) {
  if (target.role !== UserRole.ADMIN || target.status === UserStatus.INACTIVE) return
  const admins = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE role = 'ADMIN' AND status <> 'INACTIVE' FOR UPDATE`
  if (!admins.some((a) => a.id !== target.id)) {
    throw new UserError(409, 'This is the last remaining admin — promote another account first.')
  }
}

function assertNotSelf(actorId: string, targetId: string, what: string) {
  if (actorId === targetId) throw new UserError(403, `You cannot ${what} your own account.`)
}

async function getTarget(tx: Prisma.TransactionClient, id: string) {
  const user = await tx.user.findUnique({ where: { id }, select: PUBLIC_USER })
  if (!user) throw new UserError(404, 'User not found')
  return user
}

/** Email the temporary password. A mail failure is reported, never thrown. */
async function emailCredentials(
  actorId: string,
  target: { id: string; email: string; name: string },
  password: string,
  reason: 'created' | 'reset',
  req: Request
): Promise<EmailOutcome> {
  try {
    await sendMail(await credentialsEmail({ to: target.email, name: target.name, password, reason }))
    await writeAudit({ action: 'user.credentials.sent', userId: actorId, entity: 'User', entityId: target.id, meta: { reason }, req })
    return { emailSent: true }
  } catch (err) {
    const emailError = describeMailError(err)
    await writeAudit({
      action: 'user.credentials.failed',
      userId: actorId,
      entity: 'User',
      entityId: target.id,
      meta: { reason, error: emailError },
      req,
    })
    return { emailSent: false, emailError }
  }
}

export async function createUser(actorId: string, input: CreateUserInput, req: Request) {
  const email = normaliseEmail(input.email)
  const password = generateTempPassword()
  const passwordHash = await bcrypt.hash(password, 12)

  let user: PublicUser
  try {
    user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          name: input.name,
          role: input.role,
          passwordHash,
          forcePasswordChange: true,
          createdById: actorId,
        },
        select: PUBLIC_USER,
      })
      await writeAudit(
        { action: 'user.create', userId: actorId, entity: 'User', entityId: created.id, meta: { email, role: input.role }, req },
        tx
      )
      return created
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new UserError(409, 'An account with that email already exists.')
    }
    throw err
  }

  return { user, ...(await emailCredentials(actorId, user, password, 'created', req)) }
}

export async function updateUser(actorId: string, id: string, input: UpdateUserInput, req: Request) {
  return prisma.$transaction(async (tx) => {
    const target = await getTarget(tx, id)

    if (input.role !== target.role) {
      assertNotSelf(actorId, id, 'change the role of')
      if (input.role !== UserRole.ADMIN) await assertNotLastAdmin(tx, target)
    }

    const updated = await tx.user.update({
      where: { id },
      data: { name: input.name, role: input.role },
      select: PUBLIC_USER,
    })
    await writeAudit(
      {
        action: 'user.update',
        userId: actorId,
        entity: 'User',
        entityId: id,
        meta: { from: { name: target.name, role: target.role }, to: { name: updated.name, role: updated.role } },
        req,
      },
      tx
    )
    return updated
  })
}

export async function deactivateUser(actorId: string, id: string, req: Request) {
  return prisma.$transaction(async (tx) => {
    assertNotSelf(actorId, id, 'deactivate')
    const target = await getTarget(tx, id)
    await assertNotLastAdmin(tx, target)
    const updated = await tx.user.update({ where: { id }, data: { status: UserStatus.INACTIVE }, select: PUBLIC_USER })
    await writeAudit({ action: 'user.deactivate', userId: actorId, entity: 'User', entityId: id, meta: { email: target.email }, req }, tx)
    return updated
  })
}

export async function reactivateUser(actorId: string, id: string, req: Request) {
  return prisma.$transaction(async (tx) => {
    const target = await getTarget(tx, id)
    if (target.status !== UserStatus.INACTIVE) throw new UserError(400, 'This account is not deactivated.')
    const updated = await tx.user.update({
      where: { id },
      data: { status: UserStatus.ACTIVE, failedAttempts: 0, lockedUntil: null },
      select: PUBLIC_USER,
    })
    await writeAudit({ action: 'user.reactivate', userId: actorId, entity: 'User', entityId: id, meta: { email: target.email }, req }, tx)
    return updated
  })
}

export async function unlockUser(actorId: string, id: string, req: Request) {
  return prisma.$transaction(async (tx) => {
    const target = await getTarget(tx, id)
    if (target.status === UserStatus.INACTIVE) throw new UserError(400, 'This account is deactivated, not locked — reactivate it instead.')
    const updated = await tx.user.update({
      where: { id },
      data: { status: UserStatus.ACTIVE, failedAttempts: 0, lockedUntil: null },
      select: PUBLIC_USER,
    })
    await writeAudit({ action: 'user.unlock', userId: actorId, entity: 'User', entityId: id, meta: { email: target.email }, req }, tx)
    return updated
  })
}

export async function resetPassword(actorId: string, id: string, req: Request) {
  // Resetting yourself would pin you to /change-password with an emailed
  // password; the normal change-password flow is the right tool.
  assertNotSelf(actorId, id, 'reset the password of')
  const password = generateTempPassword()
  const passwordHash = await bcrypt.hash(password, 12)

  const user = await prisma.$transaction(async (tx) => {
    const target = await getTarget(tx, id)
    if (target.status === UserStatus.INACTIVE) throw new UserError(400, 'Reactivate this account before resetting its password.')
    const updated = await tx.user.update({
      where: { id },
      data: { passwordHash, forcePasswordChange: true, failedAttempts: 0, lockedUntil: null, status: UserStatus.ACTIVE },
      select: PUBLIC_USER,
    })
    await writeAudit({ action: 'user.password.reset', userId: actorId, entity: 'User', entityId: id, meta: { email: target.email }, req }, tx)
    return updated
  })

  return { user, ...(await emailCredentials(actorId, user, password, 'reset', req)) }
}

export async function deleteUser(actorId: string, id: string, req: Request) {
  await prisma.$transaction(async (tx) => {
    assertNotSelf(actorId, id, 'delete')
    const target = await getTarget(tx, id)
    await assertNotLastAdmin(tx, target)
    await tx.user.delete({ where: { id } })
    await writeAudit(
      { action: 'user.delete', userId: actorId, entity: 'User', entityId: id, meta: { email: target.email, role: target.role }, req },
      tx
    )
  })
}

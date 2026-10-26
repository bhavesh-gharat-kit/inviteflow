import { NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { requireUser } from '@/lib/rbac'
import { changePasswordSchema } from '@/lib/validation/auth'
import { getClientIp } from '@/lib/utils'

export async function POST(req: Request) {
  // requireUser, not requirePermission: an account that owes a forced password
  // change must be able to reach exactly this endpoint and nothing else.
  const guard = await requireUser()
  if (!guard.ok) return guard.response

  const parsed = changePasswordSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid input', issues: parsed.error.flatten().fieldErrors },
      { status: 400 }
    )
  }

  const { currentPassword, newPassword } = parsed.data

  const user = await prisma.user.findUnique({
    where: { id: guard.user.id },
    select: { id: true, passwordHash: true },
  })
  if (!user) return NextResponse.json({ error: 'Account not found' }, { status: 404 })

  const ok = await bcrypt.compare(currentPassword, user.passwordHash)
  if (!ok) {
    return NextResponse.json({ error: 'Current password is incorrect' }, { status: 400 })
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await bcrypt.hash(newPassword, 12),
      forcePasswordChange: false,
    },
  })

  await prisma.auditLog.create({
    data: {
      action: 'user.password.change',
      userId: user.id,
      entity: 'User',
      entityId: user.id,
      ip: getClientIp(req),
    },
  })

  return NextResponse.json({ ok: true })
}

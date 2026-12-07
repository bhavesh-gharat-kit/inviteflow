/**
 * scripts/reset-password.ts — reset an account's password from the command line.
 *
 *   npm run user:reset-password -- --email a@b.com
 *
 * The recovery path for when nobody can sign in to use the Users screen (for
 * example, the only admin forgot their password). It mirrors resetPassword() in
 * src/lib/users.ts: a new temporary password, forcePasswordChange = true, the
 * failed-attempt counter and any lockout cleared, and the account reactivated.
 *
 * The temporary password is appended to .admin-credentials.txt (gitignored)
 * rather than printed, so it stays out of shell history and logs.
 */
import 'dotenv/config'
import { randomInt } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import bcrypt from 'bcryptjs'
import { PrismaClient, UserStatus } from '@prisma/client'

const prisma = new PrismaClient()

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(`--${flag}`)
  return i !== -1 ? process.argv[i + 1] : undefined
}

/** 16 chars, guaranteed to contain a letter and a digit (the password policy). */
function generatePassword(): string {
  const letters = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ'
  const digits = '23456789'
  const all = letters + digits
  const chars = [letters[randomInt(letters.length)], digits[randomInt(digits.length)]]
  while (chars.length < 16) chars.push(all[randomInt(all.length)])
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

async function main() {
  const email = arg('email')?.toLowerCase().trim()
  if (!email) {
    console.error('Usage: npm run user:reset-password -- --email <email>')
    process.exit(1)
  }

  const user = await prisma.user.findUnique({ where: { email } })
  if (!user) {
    console.error(`[reset-password] No account for ${email}.`)
    process.exit(1)
  }

  const password = generatePassword()

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await bcrypt.hash(password, 12),
        forcePasswordChange: true,
        failedAttempts: 0,
        lockedUntil: null,
        status: UserStatus.ACTIVE,
      },
    }),
    prisma.auditLog.create({
      data: {
        action: 'user.password.reset',
        entity: 'User',
        entityId: user.id,
        meta: { email: user.email, via: 'cli' },
      },
    }),
  ])

  appendFileSync(
    join(process.cwd(), '.admin-credentials.txt'),
    `\n${new Date().toISOString()}  password reset (${user.role})\nemail:    ${user.email}\npassword: ${password}\n` +
      'One-time password: you must change it at sign-in. Delete this file afterwards.\n',
    { mode: 0o600 }
  )

  console.log(`[reset-password] ${user.email} reset; lockout cleared, password change forced at next sign-in.`)
  console.log('[reset-password] Temporary password appended to .admin-credentials.txt')
}

main()
  .catch((err) => {
    console.error('[reset-password] failed:', err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())

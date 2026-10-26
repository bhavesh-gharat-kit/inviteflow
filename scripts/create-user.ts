/**
 * scripts/create-user.ts — create an account from the command line.
 *
 *   npm run user:create -- --email a@b.com --name "A B" --role MANAGER
 *
 * Phase 1 adds the admin UI for this; the CLI stays useful for bootstrapping an
 * environment and for recovering access when no admin can sign in.
 *
 * The generated password is appended to .admin-credentials.txt (gitignored)
 * rather than printed, so it stays out of shell history and CI logs. The
 * account starts with forcePasswordChange = true.
 */
import 'dotenv/config'
import { randomInt } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import bcrypt from 'bcryptjs'
import { PrismaClient, UserRole, UserStatus } from '@prisma/client'

const prisma = new PrismaClient()

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(`--${flag}`)
  return i !== -1 ? process.argv[i + 1] : undefined
}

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
  const name = arg('name')?.trim()
  const role = (arg('role') ?? 'VIEWER').toUpperCase() as UserRole
  // --password is for seeding a known test account; omit it in real use.
  const explicitPassword = arg('password')

  if (!email || !name) {
    console.error('Usage: npm run user:create -- --email <email> --name "<name>" [--role ADMIN|MANAGER|VIEWER]')
    process.exit(1)
  }
  if (!Object.values(UserRole).includes(role)) {
    console.error(`Invalid role "${role}". One of: ${Object.values(UserRole).join(', ')}`)
    process.exit(1)
  }

  if (await prisma.user.findUnique({ where: { email } })) {
    console.error(`[create-user] ${email} already exists.`)
    process.exit(1)
  }

  const password = explicitPassword ?? generatePassword()

  const user = await prisma.user.create({
    data: {
      email,
      name,
      passwordHash: await bcrypt.hash(password, 12),
      role,
      status: UserStatus.ACTIVE,
      forcePasswordChange: !explicitPassword,
    },
  })

  await prisma.auditLog.create({
    data: { action: 'user.create', entity: 'User', entityId: user.id, meta: { via: 'cli', role } },
  })

  if (explicitPassword) {
    console.log(`[create-user] ${email} created as ${role} with the supplied password.`)
  } else {
    appendFileSync(
      join(process.cwd(), '.admin-credentials.txt'),
      `\n${new Date().toISOString()}  ${role}\nemail:    ${email}\npassword: ${password}\n`,
      { mode: 0o600 }
    )
    console.log(`[create-user] ${email} created as ${role}.`)
    console.log('[create-user] One-time password appended to .admin-credentials.txt')
  }
}

main()
  .catch((err) => {
    console.error('[create-user] failed:', err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())

/**
 * prisma/seed.ts — bootstrap the first ADMIN account.
 *
 *   npm run db:seed
 *
 * Idempotent: if any ADMIN already exists it does nothing, so it is safe to run
 * again after a migration.
 *
 * The generated password is written to .admin-credentials.txt (gitignored) and
 * deliberately NOT printed, so it does not end up in shell history, CI logs or
 * a terminal someone is screen-sharing. The account starts with
 * forcePasswordChange = true, so that temporary password works exactly once.
 */
import 'dotenv/config'
import { randomInt } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import bcrypt from 'bcryptjs'
import { PrismaClient, UserRole, UserStatus } from '@prisma/client'

const prisma = new PrismaClient()

const ADMIN_EMAIL = (process.env.SEED_ADMIN_EMAIL ?? 'kumardwivedi862@gmail.com').toLowerCase()
const ADMIN_NAME = process.env.SEED_ADMIN_NAME ?? 'Bhavesh Gharat'

/** 16 chars, guaranteed to contain a letter and a digit (the password policy). */
function generatePassword(): string {
  const letters = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ' // no l/I/O
  const digits = '23456789'
  const all = letters + digits
  const chars = [letters[randomInt(letters.length)], digits[randomInt(digits.length)]]
  while (chars.length < 16) chars.push(all[randomInt(all.length)])
  // Fisher-Yates, so the guaranteed letter and digit are not always first.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

async function main() {
  const existingAdmin = await prisma.user.findFirst({ where: { role: UserRole.ADMIN } })
  if (existingAdmin) {
    console.log(`[seed] An admin already exists (${existingAdmin.email}). Nothing to do.`)
    return
  }

  const password = generatePassword()

  const user = await prisma.user.create({
    data: {
      email: ADMIN_EMAIL,
      name: ADMIN_NAME,
      passwordHash: await bcrypt.hash(password, 12),
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
      forcePasswordChange: true,
    },
  })

  const credentialsPath = join(process.cwd(), '.admin-credentials.txt')
  writeFileSync(
    credentialsPath,
    [
      'InviteFlow — first admin account',
      `created: ${new Date().toISOString()}`,
      '',
      `email:    ${user.email}`,
      `password: ${password}`,
      '',
      'This is a one-time password: you must change it at first sign-in.',
      'Delete this file once you have signed in.',
      '',
    ].join('\n'),
    { mode: 0o600 }
  )

  await prisma.auditLog.create({
    data: { action: 'user.create', entity: 'User', entityId: user.id, meta: { via: 'seed', role: 'ADMIN' } },
  })

  console.log(`[seed] Admin created: ${user.email}`)
  console.log(`[seed] One-time password written to .admin-credentials.txt (delete it after signing in).`)
}

main()
  .catch((err) => {
    console.error('[seed] failed:', err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())

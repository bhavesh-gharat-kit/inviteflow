/** Puts the DB settings back the way phase4-setup.ts found them. */
import 'dotenv/config'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
const SETTINGS_BACKUP = process.env.QA_SETTINGS_BACKUP ?? join(tmpdir(), 'inviteflow-qa-settings-backup.json')

async function main() {
  const { rows, keys } = JSON.parse(readFileSync(SETTINGS_BACKUP, 'utf8')) as {
    rows: { key: string; value: string; updatedById: string | null }[]
    keys: string[]
  }
  // Anything the QA run created that was not there before is deleted, so the
  // env defaults take over again rather than a QA value being frozen into the DB.
  const had = new Set(rows.map((r) => r.key))
  await prisma.setting.deleteMany({ where: { key: { in: keys.filter((k) => !had.has(k)) } } })
  for (const row of rows) {
    await prisma.setting.upsert({
      where: { key: row.key },
      create: { key: row.key, value: row.value, updatedById: row.updatedById },
      update: { value: row.value, updatedById: row.updatedById },
    })
  }
  console.log(`restored ${rows.length} setting row(s), removed ${keys.filter((k) => !had.has(k)).length} QA-only row(s)`)
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())

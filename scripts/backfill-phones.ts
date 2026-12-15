/**
 * scripts/backfill-phones.ts — fill `contacts.phone_e164` for existing rows.
 *   npm run contacts:backfill-phones -- --dry-run
 *   npm run contacts:backfill-phones
 *
 * Phase 9 added the derived column; every contact imported before it has the
 * column NULL and is therefore invisible to a WhatsApp audience. This walks the
 * table once and fills it.
 *
 * Safe to run repeatedly. It only ever writes a row whose computed value
 * differs from what is stored, so a second run reports zero changes, and it
 * never touches `contacts.phone` — the original text stays exactly as the
 * source file had it.
 *
 * --dry-run prints the summary and the sample of unreadable numbers without
 * writing anything, which is the honest way to find out how much of the list is
 * actually reachable before promising anybody a campaign.
 */
import 'dotenv/config'
import { prisma } from '@/lib/prisma'
import { normalisePhone } from '@/lib/whatsapp/phone'
import { defaultCountryCode } from '@/lib/whatsapp/contact-phone'

const CHUNK = 1_000
const SAMPLE = 15

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const countryCode = await defaultCountryCode()

  if (countryCode === '') {
    console.warn(
      'No default country code is set (Settings → WhatsApp Cloud API, or WA_DEFAULT_COUNTRY_CODE).\n' +
        'Without one, a number stored without a country code cannot be read and will be left NULL.'
    )
  } else {
    console.info(`Default country code: +${countryCode}`)
  }

  let cursor: string | undefined
  let scanned = 0
  let filled = 0
  let changed = 0
  let cleared = 0
  let unreadable = 0
  let blank = 0
  const samples: string[] = []

  for (;;) {
    const rows = await prisma.contact.findMany({
      select: { id: true, phone: true, phoneE164: true },
      orderBy: { id: 'asc' },
      take: CHUNK,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    })
    if (rows.length === 0) break
    cursor = rows[rows.length - 1].id
    scanned += rows.length

    for (const row of rows) {
      const computed = normalisePhone(row.phone, { defaultCountryCode: countryCode })

      if (!row.phone || row.phone.trim() === '') {
        blank++
      } else if (computed === null) {
        unreadable++
        if (samples.length < SAMPLE) samples.push(row.phone)
      }

      if (computed === row.phoneE164) continue

      if (computed === null) cleared++
      else if (row.phoneE164 === null) filled++
      else changed++

      if (!dryRun) {
        await prisma.contact.update({ where: { id: row.id }, data: { phoneE164: computed } })
      }
    }

    process.stdout.write(`\rscanned ${scanned.toLocaleString('en-IN')}…`)
    if (rows.length < CHUNK) break
  }

  const reachable = await (dryRun
    ? Promise.resolve(null)
    : prisma.contact.count({ where: { phoneE164: { not: null }, status: 'ACTIVE' } }))

  console.info(`\n\n${dryRun ? 'Would change' : 'Changed'}:`)
  console.info(`  filled (was NULL)      ${filled.toLocaleString('en-IN')}`)
  console.info(`  corrected              ${changed.toLocaleString('en-IN')}`)
  console.info(`  cleared (now unusable) ${cleared.toLocaleString('en-IN')}`)
  console.info(`\nOf ${scanned.toLocaleString('en-IN')} contacts:`)
  console.info(`  no phone at all        ${blank.toLocaleString('en-IN')}`)
  console.info(`  phone not readable     ${unreadable.toLocaleString('en-IN')}`)
  if (reachable !== null) console.info(`  reachable on WhatsApp  ${reachable.toLocaleString('en-IN')} (active contacts)`)

  if (samples.length > 0) {
    console.info('\nExamples that could not be read — fix these on the contact, or widen the rules in lib/whatsapp/phone.ts:')
    for (const s of samples) console.info(`  "${s}"`)
  }
  if (dryRun) console.info('\nDry run: nothing was written.')
}

main()
  .catch((err) => {
    console.error('\nBackfill failed:', err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

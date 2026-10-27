/**
 * scripts/qa/phase7-check.ts — the phase 7 acceptance run (follow-up sequences).
 *
 * Needs the SMTP sink and phase4-setup.ts (which points the SMTP settings at it):
 *
 *   node scripts/qa/smtp-sink.mjs 2525 /tmp/sink.log &
 *   npx tsx scripts/qa/phase4-setup.ts --contacts 3
 *   npx tsx scripts/qa/phase7-check.ts
 *   npx tsx scripts/qa/phase7-teardown.ts --yes ; npx tsx scripts/qa/phase4-restore.ts
 *
 * It drives the REAL evaluator and the REAL dispatcher (in-process); "time passing"
 * is the evaluator's injectable `now`. Every claim is asserted against SQL, and the
 * SQL is printed. Exits non-zero if any assertion fails.
 */
import 'dotenv/config'
import { readFileSync } from 'node:fs'
import { PrismaClient, Prisma } from '@prisma/client'
import { launchCampaign, buildPreview } from '@/lib/campaigns/service'
import { dispatchChunk } from '@/lib/sending/dispatcher'
import { runSequences } from '@/lib/sequences/evaluator'
import { createSequence, enrolFromList, setSequenceActive } from '@/lib/sequences/service'
import { recordOpen, unsubscribe } from '@/lib/tracking/service'
import type { SequenceInput } from '@/lib/validation/sequences'

const prisma = new PrismaClient()
const req = new Request('http://localhost/qa')
const DAY = 86_400_000
let failures = 0

function check(label: string, ok: boolean, detail = '') {
  if (!ok) failures++
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`)
}
async function sql<T = Record<string, unknown>>(label: string, query: string, ...params: unknown[]): Promise<T[]> {
  const rows = (await prisma.$queryRawUnsafe(query, ...params)) as Record<string, unknown>[]
  const clean = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])))
  console.log(`\n  SQL> ${label}\n       ${query.replace(/\s+/g, ' ').trim()}`)
  console.table(clean)
  return clean as T[]
}
const n = async (query: string, ...params: unknown[]) => Number(((await prisma.$queryRawUnsafe(query, ...params)) as { c: bigint }[])[0].c)
async function drain() {
  for (let i = 0; i < 20; i++) if ((await dispatchChunk({ budgetMs: 30_000 })).claimed === 0) break
}
function sinkRecipients(): Map<string, number> {
  const out = new Map<string, number>()
  for (const line of readFileSync('/tmp/claude-1000/sink.log', 'utf8').split('\n').filter(Boolean)) {
    try {
      const to = String(JSON.parse(line).to ?? '').toLowerCase()
      out.set(to, (out.get(to) ?? 0) + 1)
    } catch {}
  }
  return out
}

async function mkList(name: string, prefix: string, count: number) {
  const list = await prisma.contactList.upsert({ where: { name }, create: { name, description: 'phase 7 QA' }, update: {} })
  const emails = Array.from({ length: count }, (_, i) => `${prefix}${String(i + 1).padStart(4, '0')}@example.test`)
  await prisma.contact.createMany({ skipDuplicates: true, data: emails.map((email, i) => ({ email, name: `Seq ${i + 1}`, organisation: `Seq Institute ${i + 1}`, source: 'qa-phase7' })) })
  const rows = await prisma.contact.findMany({ where: { email: { in: emails } }, select: { id: true, email: true }, orderBy: { email: 'asc' } })
  await prisma.contactListMember.createMany({ skipDuplicates: true, data: rows.map((r) => ({ listId: list.id, contactId: r.id })) })
  return { list, contacts: rows }
}
const tokenFor = async (email: string) => (await prisma.unsubscribeToken.findFirstOrThrow({ where: { email }, orderBy: { id: 'desc' } })).token

async function main() {
  const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' }, select: { id: true } })
  const tpl = async (name: string, body: string) =>
    prisma.template.upsert({
      where: { name },
      create: { name, subject: `${name} for {{contact.organisation|you}}`, htmlBody: `<p>${body} <a href="{{unsubscribe_url}}">unsubscribe</a></p>`, textBody: `${body}\n{{unsubscribe_url}}\n`, variables: ['contact.organisation', 'unsubscribe_url'] },
      update: {},
    })
  const t0 = await tpl('QA — phase 7 original', 'Original invitation.')
  const t1 = await tpl('QA — phase 7 reminder 1', 'Gentle reminder.')
  const t2 = await tpl('QA — phase 7 reminder 2', 'Final reminder.')
  const seqInput = (name: string, extra: Partial<SequenceInput>, steps: SequenceInput['steps']): SequenceInput => ({ name, description: null, campaignId: null, eventId: null, maxFollowUps: 3, steps, ...extra })

  // ═══ A. two steps, 0-day offsets, step 2 only for non-openers ═════════════
  console.log('\n══ A. 2-step sequence, 0-day offsets, step 2 = NO_OPEN ══')
  const A = await mkList('QA — phase 7 A', 'qa-seqa-', 6)
  const campaign = await prisma.campaign.create({
    data: { name: 'QA phase 7 — source', templateId: t0.id, status: 'DRAFT', createdById: admin.id, fromEmail: 'qa@example.test', fromName: 'InviteFlow QA', lists: { create: [{ listId: A.list.id }] } },
  })
  const seqA = await createSequence(admin.id, seqInput('QA phase 7 — A', { campaignId: campaign.id }, [
    { offsetDays: 0, condition: 'ALWAYS', templateId: t1.id },
    { offsetDays: 0, condition: 'NO_OPEN', templateId: t2.id },
  ]), req)
  await setSequenceActive(admin.id, seqA.id, true, req)
  const pv = await buildPreview(campaign.id)
  await launchCampaign(admin.id, campaign.id, pv.audience.eligible, req)
  await drain()
  check('source campaign sent to all 6', (await n(`SELECT COUNT(*) c FROM messages WHERE campaign_id=? AND status='SENT'`, campaign.id)) === 6)

  const r1 = await runSequences({ budgetMs: 20_000, sequenceId: seqA.id })
  console.log(`  run 1 → enrolled ${r1.enrolled}, enqueued ${r1.enqueued}`)
  const steps = await prisma.sequenceStep.findMany({ where: { sequenceId: seqA.id }, orderBy: { position: 'asc' } })
  const step1c = steps[0].campaignId!
  check('run 1 enrolled all 6 sent contacts and enqueued step 1 for each', r1.enrolled >= 6 && (await n(`SELECT COUNT(*) c FROM messages WHERE campaign_id=? AND status='PENDING'`, step1c)) === 6)

  const before = await n(`SELECT COUNT(*) c FROM messages m JOIN campaigns c ON c.id=m.campaign_id WHERE c.is_follow_up=1`)
  const r2 = await runSequences({ budgetMs: 20_000, sequenceId: seqA.id })
  const after = await n(`SELECT COUNT(*) c FROM messages m JOIN campaigns c ON c.id=m.campaign_id WHERE c.is_follow_up=1`)
  check('run 2 immediately after enqueues NOTHING', r2.enqueued === 0 && after === before, `enqueued=${r2.enqueued}, follow-up messages ${before}→${after}`)
  await sql('follow-up messages per (campaign, contact) — any row with count>1 would be a double enqueue',
    `SELECT m.campaign_id, COUNT(*) AS messages, COUNT(DISTINCT m.contact_id) AS contacts, MAX(per.c) AS max_per_contact
       FROM messages m JOIN (SELECT campaign_id, contact_id, COUNT(*) c FROM messages GROUP BY campaign_id, contact_id) per
         ON per.campaign_id=m.campaign_id AND per.contact_id=m.contact_id
       JOIN campaigns c ON c.id=m.campaign_id WHERE c.is_follow_up=1 AND c.id IN (?, ?) GROUP BY m.campaign_id`, step1c, steps[1].campaignId ?? '')
  await sql('enrolment state after the two runs (current_step advanced with the enqueue)',
    `SELECT current_step, steps_enqueued, status, COUNT(*) AS enrolments FROM sequence_enrollments WHERE sequence_id=? GROUP BY current_step, steps_enqueued, status`, seqA.id)

  await drain()
  check('step 1 delivered to all 6', (await n(`SELECT COUNT(*) c FROM messages WHERE campaign_id=? AND status='SENT'`, step1c)) === 6)
  // Two contacts open the reminder, via the real tracking-pixel code path.
  const openers = A.contacts.slice(0, 2)
  for (const c of openers) {
    const m = await prisma.message.findFirstOrThrow({ where: { campaignId: step1c, contactId: c.id }, select: { trackingToken: true } })
    await recordOpen(m.trackingToken!)
  }
  // Run 2 found step 1 still queued and deferred each enrolment 5 minutes (one follow-up in flight at a time).
  const later = () => new Date(Date.now() + 6 * 60_000)
  const r3 = await runSequences({ budgetMs: 20_000, sequenceId: seqA.id, now: later() })
  const step2c = (await prisma.sequenceStep.findUniqueOrThrow({ where: { id: steps[1].id } })).campaignId!
  check('step 2 enqueued for the 4 who did not open, skipped for the 2 who did', r3.enqueued === 4 && r3.skipped === 2, `enqueued=${r3.enqueued} skipped=${r3.skipped}`)
  const step2Rows = await sql('who got step 2', `SELECT c.email, m.status FROM messages m JOIN contacts c ON c.id=m.contact_id WHERE m.campaign_id=? ORDER BY c.email`, step2c)
  check('no opener received step 2', openers.every((o) => !step2Rows.some((r) => r.email === o.email)))
  const r4 = await runSequences({ budgetMs: 20_000, sequenceId: seqA.id, now: later() })
  check('run 4 enqueues nothing and the enrolments are finished', r4.enqueued === 0 && (await n(`SELECT COUNT(*) c FROM sequence_enrollments WHERE sequence_id=? AND status='STOPPED' AND stopped_reason='FINISHED'`, seqA.id)) === 6)
  await drain()
  await sql('enrolments by outcome', `SELECT status, stopped_reason, steps_enqueued, steps_skipped, COUNT(*) AS n FROM sequence_enrollments WHERE sequence_id=? GROUP BY 1,2,3,4`, seqA.id)
  const sink = sinkRecipients()
  const perAddr = A.contacts.map((c) => sink.get(c.email!) ?? 0)
  check('SMTP sink saw each contact the right number of times (openers 2: original+step1; others 3)', perAddr.slice(0, 2).every((x) => x === 2) && perAddr.slice(2).every((x) => x === 3), `per address: ${perAddr.join(',')}`)

  // ═══ B. unsubscribe mid-sequence ══════════════════════════════════════════
  console.log('\n══ B. unsubscribing mid-sequence (3 steps, 1-day gaps) ══')
  const B = await mkList('QA — phase 7 B', 'qa-seqb-', 4)
  // Seed them as "already emailed" so each has an unsubscribe token to click.
  const seqB = await createSequence(admin.id, seqInput('QA phase 7 — B', {}, [
    { offsetDays: 0, condition: 'ALWAYS', templateId: t1.id },
    { offsetDays: 1, condition: 'ALWAYS', templateId: t1.id },
    { offsetDays: 1, condition: 'ALWAYS', templateId: t2.id },
  ]), req)
  await setSequenceActive(admin.id, seqB.id, true, req)
  const enr1 = await enrolFromList(admin.id, seqB.id, B.list.id, req)
  const enr2 = await enrolFromList(admin.id, seqB.id, B.list.id, req)
  check('enrolling the same list twice adds nobody the second time', enr1.enrolled === 4 && enr2.enrolled === 0 && enr2.alreadyEnrolled === 4)
  let dup = false
  try {
    await prisma.sequenceEnrollment.create({ data: { sequenceId: seqB.id, contactId: B.contacts[0].id, nextRunAt: new Date() } })
  } catch (e) {
    dup = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
  }
  check('the database itself refuses a second enrolment for the same (sequence, contact)', dup)

  await runSequences({ budgetMs: 20_000, sequenceId: seqB.id })
  await drain()
  const T = Date.now()
  const rB2 = await runSequences({ budgetMs: 20_000, sequenceId: seqB.id, now: new Date(T + 1.5 * DAY) })
  check('step 2 enqueued for all 4 a day and a half later', rB2.enqueued === 4, `enqueued=${rB2.enqueued}`)
  // Contact 1 unsubscribes AFTER step 2 was queued, BEFORE it is sent → the dispatcher's send-time check.
  const c1 = B.contacts[0], c2 = B.contacts[1]
  await unsubscribe(await tokenFor(c1.email!), req)
  await drain()
  const step2B = (await prisma.sequenceStep.findFirstOrThrow({ where: { sequenceId: seqB.id, position: 2 } })).campaignId!
  const m1 = await prisma.message.findFirstOrThrow({ where: { campaignId: step2B, contactId: c1.id } })
  check('queued step 2 to the unsubscriber was SKIPPED by the dispatcher at send time', m1.status === 'SKIPPED' && /suppressed/.test(m1.error ?? ''), `${m1.status}: ${m1.error}`)
  // Contact 2 unsubscribes after step 2 SENT, before step 3 → the evaluator's enqueue-time check.
  await unsubscribe(await tokenFor(c2.email!), req)
  const rB3 = await runSequences({ budgetMs: 20_000, sequenceId: seqB.id, now: new Date(T + 3 * DAY) })
  const step3B = (await prisma.sequenceStep.findFirstOrThrow({ where: { sequenceId: seqB.id, position: 3 } })).campaignId
  const got3 = step3B ? await prisma.message.findMany({ where: { campaignId: step3B }, select: { contactId: true } }) : []
  check('step 3 enqueued only for the 2 still subscribed', got3.length === 2 && !got3.some((g) => g.contactId === c1.id || g.contactId === c2.id), `step-3 messages=${got3.length}`)
  const stops = await sql('stop reasons recorded for sequence B', `SELECT c.email, e.status, e.stopped_reason, e.current_step, e.steps_enqueued FROM sequence_enrollments e JOIN contacts c ON c.id=e.contact_id WHERE e.sequence_id=? ORDER BY c.email`, seqB.id)
  check('both unsubscribers: STOPPED / UNSUBSCRIBED', [c1, c2].every((c) => stops.some((s) => s.email === c.email && s.status === 'STOPPED' && s.stopped_reason === 'UNSUBSCRIBED')), JSON.stringify(rB3.stopped))
  check('the other two ran to the end: STOPPED / FINISHED', stops.filter((s) => s.stopped_reason === 'FINISHED').length === 2)
  await drain()

  // ═══ C. RSVP stops it; NO_RSVP only reaches the silent ════════════════════
  console.log('\n══ C. RSVP submitted ══')
  const C = await mkList('QA — phase 7 C', 'qa-seqc-', 3)
  const event = await prisma.event.create({ data: { name: 'QA phase 7 event', slug: `qa-phase7-${Date.now()}`, startsAt: new Date(Date.now() + 7 * DAY), formSchema: [], createdById: admin.id } })
  await prisma.invitation.createMany({
    data: C.contacts.map((c, i) => ({ eventId: event.id, contactId: c.id, token: `qa7${Date.now().toString(36)}${i}`.padEnd(24, 'x'), status: i === 0 ? 'ACCEPTED' : 'INVITED' })),
  })
  const seqC = await createSequence(admin.id, seqInput('QA phase 7 — C', { eventId: event.id }, [
    { offsetDays: 0, condition: 'NO_RSVP', templateId: t1.id },
    { offsetDays: 1, condition: 'NO_RSVP', templateId: t2.id },
  ]), req)
  await setSequenceActive(admin.id, seqC.id, true, req)
  await enrolFromList(admin.id, seqC.id, C.list.id, req)
  const rC = await runSequences({ budgetMs: 20_000, sequenceId: seqC.id })
  check('the contact who accepted was stopped with RSVP and sent nothing; the other two were queued', rC.enqueued === 2 && rC.stoppedBySweep >= 1, `enqueued=${rC.enqueued} swept=${rC.stoppedBySweep}`)
  await sql('sequence C', `SELECT c.email, e.status, e.stopped_reason, e.steps_enqueued FROM sequence_enrollments e JOIN contacts c ON c.id=e.contact_id WHERE e.sequence_id=? ORDER BY c.email`, seqC.id)
  await drain()

  // ═══ D. follow-up ceiling ═════════════════════════════════════════════════
  console.log('\n══ D. maximum follow-ups ══')
  const D = await mkList('QA — phase 7 D', 'qa-seqd-', 3)
  const seqD = await createSequence(admin.id, seqInput('QA phase 7 — D', { maxFollowUps: 1 }, [
    { offsetDays: 0, condition: 'ALWAYS', templateId: t1.id },
    { offsetDays: 0, condition: 'ALWAYS', templateId: t1.id },
    { offsetDays: 0, condition: 'ALWAYS', templateId: t2.id },
  ]), req)
  await setSequenceActive(admin.id, seqD.id, true, req)
  await enrolFromList(admin.id, seqD.id, D.list.id, req)
  await runSequences({ budgetMs: 20_000, sequenceId: seqD.id })
  await drain()
  await runSequences({ budgetMs: 20_000, sequenceId: seqD.id, now: new Date(Date.now() + 5 * DAY) })
  await sql('sequence D (3 steps, maxFollowUps = 1)', `SELECT status, stopped_reason, current_step, steps_enqueued, COUNT(*) n FROM sequence_enrollments WHERE sequence_id=? GROUP BY 1,2,3,4`, seqD.id)
  check('every contact got exactly one follow-up and stopped MAX_FOLLOWUPS', (await n(`SELECT COUNT(*) c FROM sequence_enrollments WHERE sequence_id=? AND stopped_reason='MAX_FOLLOWUPS' AND steps_enqueued=1`, seqD.id)) === 3)

  // ═══ E. two evaluators at once ════════════════════════════════════════════
  console.log('\n══ E. three evaluators racing ══')
  const seqE = await createSequence(admin.id, seqInput('QA phase 7 — E', {}, [{ offsetDays: 0, condition: 'ALWAYS', templateId: t1.id }]), req)
  await setSequenceActive(admin.id, seqE.id, true, req)
  const E = await enrolFromList(admin.id, seqE.id, A.list.id, req)
  const runs = await Promise.all([1, 2, 3].map(() => runSequences({ budgetMs: 20_000, sequenceId: seqE.id })))
  const total = runs.reduce((s, r) => s + r.enqueued, 0)
  const stepE = (await prisma.sequenceStep.findFirstOrThrow({ where: { sequenceId: seqE.id } })).campaignId!
  check(`3 concurrent runs enqueued ${E.enrolled} messages in total, not ${E.enrolled * 3}`, total === E.enrolled && (await n(`SELECT COUNT(*) c FROM messages WHERE campaign_id=?`, stepE)) === E.enrolled, `per run: ${runs.map((r) => r.enqueued).join('/')}`)
  await drain()

  console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
  process.exitCode = failures === 0 ? 0 : 1
}

main().catch((e) => { console.error(e); process.exitCode = 1 }).finally(() => prisma.$disconnect())

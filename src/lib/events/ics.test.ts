// Tests for the .ics generator. Node's built-in runner: `npm test`.
//
// The three things a calendar app actually rejects a file for — LF endings,
// unescaped TEXT, and lines folded past 75 octets — are all checked here,
// because none of them is visible by eye in the generated file.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIcs, foldLine, icsDate, icsFilename } from './ics'

const base = {
  uid: 'rsvp-abc@inviteflow',
  title: 'Hackathon 2026',
  startsAt: new Date('2026-11-15T04:00:00.000Z'),
  endsAt: new Date('2026-11-15T12:30:00.000Z'),
}

test('dates are written as UTC basic format', () => {
  assert.equal(icsDate(new Date('2026-11-15T04:00:00.000Z')), '20261115T040000Z')
  // Single digits are padded; a year is four characters.
  assert.equal(icsDate(new Date('2026-01-02T03:04:05.000Z')), '20260102T030405Z')
})

test('every line ends CRLF and the envelope is well formed', () => {
  const ics = buildIcs(base)
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'))
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'))
  // No bare LF anywhere: Outlook rejects LF-only files outright.
  assert.equal(/[^\r]\n/.test(ics), false)
  assert.ok(ics.includes('VERSION:2.0\r\n'))
  assert.ok(ics.includes('DTSTART:20261115T040000Z\r\n'))
  assert.ok(ics.includes('DTEND:20261115T123000Z\r\n'))
})

test('a missing end time becomes one hour', () => {
  const ics = buildIcs({ ...base, endsAt: null })
  assert.ok(ics.includes('DTSTART:20261115T040000Z\r\n'))
  assert.ok(ics.includes('DTEND:20261115T050000Z\r\n'))
})

test('TEXT values escape backslash, semicolon, comma and newline — in that order', () => {
  const ics = buildIcs({
    ...base,
    title: 'A, B; C \\ D',
    description: 'line one\nline two',
    location: 'Hall 1, Pune',
  })
  assert.ok(ics.includes('SUMMARY:A\\, B\\; C \\\\ D'))
  assert.ok(ics.includes('DESCRIPTION:line one\\nline two'))
  assert.ok(ics.includes('LOCATION:Hall 1\\, Pune'))
})

test('a value cannot inject a new property', () => {
  // The classic: a venue containing CRLF + a property name. Escaped to \n,
  // so it stays inside LOCATION instead of becoming a new line.
  const ics = buildIcs({ ...base, location: 'Hall\r\nSUMMARY:Injected' })
  assert.equal(ics.includes('\r\nSUMMARY:Injected'), false)
  assert.ok(ics.includes('LOCATION:Hall\\nSUMMARY:Injected'))
})

test('long lines fold at 75 octets with a leading space on continuations', () => {
  const line = `SUMMARY:${'x'.repeat(200)}`
  const folded = foldLine(line)
  for (const part of folded.split('\r\n')) {
    assert.ok(Buffer.byteLength(part, 'utf8') <= 75, `line is ${Buffer.byteLength(part, 'utf8')} octets`)
  }
  // Continuations begin with exactly one space, and unfolding restores the original.
  const parts = folded.split('\r\n')
  assert.ok(parts.slice(1).every((p) => p.startsWith(' ')))
  assert.equal(parts[0] + parts.slice(1).map((p) => p.slice(1)).join(''), line)
})

test('folding measures octets, not characters, and never splits a code point', () => {
  // Devanagari is 3 bytes per character in UTF-8: 40 characters is 120 octets,
  // so counting characters would produce an over-long line.
  const line = `SUMMARY:${'न'.repeat(40)}`
  const folded = foldLine(line)
  for (const part of folded.split('\r\n')) {
    assert.ok(Buffer.byteLength(part, 'utf8') <= 75)
    // A split code point would show up as U+FFFD after the round trip.
    assert.equal(part.includes('�'), false)
  }
  const parts = folded.split('\r\n')
  assert.equal(parts[0] + parts.slice(1).map((p) => p.slice(1)).join(''), line)
})

test('an alarm and a stable UID are present', () => {
  const ics = buildIcs(base)
  assert.ok(ics.includes('UID:rsvp-abc@inviteflow'))
  assert.ok(ics.includes('BEGIN:VALARM'))
  assert.ok(ics.includes('TRIGGER:-P1D'))
  assert.ok(ics.includes('END:VALARM'))
  // PUBLISH, not REQUEST: this is a save-the-date, not an iTIP meeting request.
  assert.ok(ics.includes('METHOD:PUBLISH'))
})

test('the organiser is only written when there is one', () => {
  assert.equal(buildIcs(base).includes('ORGANIZER'), false)
  const withOrg = buildIcs({ ...base, organiser: { name: 'Kumarinfotech', email: 'info@example.com' } })
  assert.ok(withOrg.includes('ORGANIZER;CN=Kumarinfotech:mailto:info@example.com'))
})

test('the filename is safe whatever the event is called', () => {
  assert.equal(icsFilename('Hackathon 2026'), 'Hackathon-2026.ics')
  assert.equal(icsFilename('../../etc/passwd'), 'etcpasswd.ics')
  assert.equal(icsFilename('  '), 'event.ics')
  assert.equal(icsFilename('नमस्ते'), 'event.ics')
  assert.ok(!icsFilename('a"b;c').includes('"'))
})

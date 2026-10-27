// Tests for the RSVP form contract.
//
// This is the only thing between a stranger's POST body and the database, so
// the cases below are the ones an attacker would actually try: extra keys,
// wrong types, out-of-range numbers, an option that is not in the list, and a
// stored schema that has been tampered with.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  EMPTY_FORM,
  parseFormSchema,
  rsvpFormSchema,
  starterForm,
  validateAnswers,
  type RsvpField,
  type RsvpFormSchema,
} from './form-schema'

const field = (over: Partial<RsvpField> & Pick<RsvpField, 'key' | 'label' | 'type'>): RsvpField => ({
  required: false,
  help: '',
  options: [],
  min: null,
  max: null,
  ...over,
})

const schema = (fields: RsvpField[]): RsvpFormSchema => ({ version: 1, fields })

// ---------------------------------------------------------------------------
// The schema itself
// ---------------------------------------------------------------------------

test('a select needs options and a duplicate key is refused', () => {
  assert.equal(rsvpFormSchema.safeParse(schema([field({ key: 'a', label: 'A', type: 'select' })])).success, false)
  const dup = schema([field({ key: 'a', label: 'A', type: 'text' }), field({ key: 'a', label: 'B', type: 'text' })])
  assert.equal(rsvpFormSchema.safeParse(dup).success, false)
})

test('only one file field per form', () => {
  const two = schema([field({ key: 'a', label: 'A', type: 'file' }), field({ key: 'b', label: 'B', type: 'file' })])
  assert.equal(rsvpFormSchema.safeParse(two).success, false)
})

test('the reserved keys keep their types', () => {
  assert.equal(rsvpFormSchema.safeParse(schema([field({ key: 'teamName', label: 'T', type: 'number' })])).success, false)
  assert.equal(rsvpFormSchema.safeParse(schema([field({ key: 'participantCount', label: 'P', type: 'text' })])).success, false)
  assert.equal(rsvpFormSchema.safeParse(schema([field({ key: 'teamName', label: 'T', type: 'text' })])).success, true)
})

test('a tampered stored schema degrades to an empty form, not to "anything goes"', () => {
  assert.deepEqual(parseFormSchema({ version: 9, fields: 'oops' }), EMPTY_FORM)
  assert.deepEqual(parseFormSchema(null), EMPTY_FORM)
  assert.deepEqual(parseFormSchema('[]'), EMPTY_FORM)
  // And an empty form accepts nothing but the accept/decline itself.
  const result = validateAnswers(EMPTY_FORM, { anything: 'at all' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.ok && result.value.answers, {})
})

test('the starter forms are valid', () => {
  for (const type of ['HACKATHON', 'TOURNAMENT', 'WEBINAR', 'SEMINAR', 'CUSTOM']) {
    assert.equal(rsvpFormSchema.safeParse(starterForm(type)).success, true, type)
  }
})

// ---------------------------------------------------------------------------
// Validating a submission
// ---------------------------------------------------------------------------

test('a key that is not in the schema is never stored', () => {
  const s = schema([field({ key: 'notes', label: 'Notes', type: 'text' })])
  const r = validateAnswers(s, { notes: 'hello', isAdmin: true, id: 'injected', __proto__: 'x' })
  assert.equal(r.ok, true)
  assert.deepEqual(r.ok && r.value.answers, { notes: 'hello' })
})

test('required is enforced and blank optional fields are simply absent', () => {
  const s = schema([
    field({ key: 'teamName', label: 'Team name', type: 'text', required: true }),
    field({ key: 'notes', label: 'Notes', type: 'textarea' }),
  ])
  const missing = validateAnswers(s, { notes: '' })
  assert.equal(missing.ok, false)
  assert.equal(missing.ok === false && missing.errors.teamName, 'Team name is required')

  const ok = validateAnswers(s, { teamName: '  Rockets  ', notes: '   ' })
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.ok && ok.value.answers, { teamName: 'Rockets' })
})

test('numbers must be whole and within the declared range', () => {
  const s = schema([field({ key: 'participantCount', label: 'Participants', type: 'number', min: 2, max: 6 })])
  assert.equal(validateAnswers(s, { participantCount: '4' }).ok, true)
  assert.equal(validateAnswers(s, { participantCount: '4.5' }).ok, false)
  assert.equal(validateAnswers(s, { participantCount: '1' }).ok, false)
  assert.equal(validateAnswers(s, { participantCount: '7' }).ok, false)
  assert.equal(validateAnswers(s, { participantCount: '-3' }).ok, false)
  assert.equal(validateAnswers(s, { participantCount: 'four' }).ok, false)
  // Not a number dressed up as one.
  assert.equal(validateAnswers(s, { participantCount: '4e2' }).ok, false)
})

test('a select only accepts an option that is actually on the list', () => {
  const s = schema([field({ key: 'track', label: 'Track', type: 'select', options: ['AI', 'Web'] })])
  assert.equal(validateAnswers(s, { track: 'AI' }).ok, true)
  const bad = validateAnswers(s, { track: 'Admin' })
  assert.equal(bad.ok, false)
  assert.equal(bad.ok === false && bad.errors.track, 'Choose one of the options for Track')
})

test('the reserved keys are promoted to their own columns', () => {
  const s = schema([
    field({ key: 'teamName', label: 'Team name', type: 'text' }),
    field({ key: 'participantCount', label: 'Participants', type: 'number' }),
    field({ key: 'notes', label: 'Notes', type: 'text' }),
  ])
  const r = validateAnswers(s, { teamName: 'Rockets', participantCount: '5', notes: 'vegetarian' })
  assert.equal(r.ok, true)
  if (!r.ok) return
  assert.equal(r.value.teamName, 'Rockets')
  assert.equal(r.value.participantCount, 5)
  // Still in `answers` too, so the renderer and the export need no special case.
  assert.deepEqual(r.value.answers, { teamName: 'Rockets', participantCount: 5, notes: 'vegetarian' })
})

test('a file field carries no value, but a required one still has to be satisfied', () => {
  const s = schema([field({ key: 'roster', label: 'Roster', type: 'file', required: true })])
  assert.equal(validateAnswers(s, {}).ok, false)
  assert.equal(validateAnswers(s, {}, { fileProvided: true }).ok, true)
  // A posted value for a file key is ignored, not stored.
  const r = validateAnswers(s, { roster: '/etc/passwd' }, { fileProvided: true })
  assert.deepEqual(r.ok && r.value.answers, {})
})

test('over-long text is refused rather than silently truncated', () => {
  const s = schema([field({ key: 'notes', label: 'Notes', type: 'text' })])
  assert.equal(validateAnswers(s, { notes: 'x'.repeat(2_000) }).ok, true)
  assert.equal(validateAnswers(s, { notes: 'x'.repeat(2_001) }).ok, false)
})

test('control characters are stripped but real newlines survive', () => {
  const s = schema([field({ key: 'notes', label: 'Notes', type: 'textarea' })])
  const r = validateAnswers(s, { notes: 'line one\nline two\u0000\u001b[31m' })
  assert.equal(r.ok, true)
  assert.equal(r.ok && r.value.answers.notes, 'line one\nline two[31m')
})

test('a non-object body is treated as empty, not as a crash', () => {
  const s = schema([field({ key: 'notes', label: 'Notes', type: 'text', required: true })])
  for (const body of [null, undefined, 'string', 42, ['a']]) {
    const r = validateAnswers(s, body)
    assert.equal(r.ok, false)
    assert.equal(r.ok === false && r.errors.notes, 'Notes is required')
  }
})

test('every reported error names its own field', () => {
  const s = schema([
    field({ key: 'teamName', label: 'Team name', type: 'text', required: true }),
    field({ key: 'participantCount', label: 'Participants', type: 'number', required: true, min: 1, max: 4 }),
  ])
  const r = validateAnswers(s, { participantCount: '9' })
  assert.equal(r.ok, false)
  if (r.ok) return
  assert.deepEqual(Object.keys(r.errors).sort(), ['participantCount', 'teamName'])
})

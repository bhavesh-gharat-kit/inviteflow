// lib/passwords.ts — temporary passwords for admin-created / reset accounts.

import { randomInt } from 'node:crypto'

// No 0/O/1/l/I: the password is read out of an email and typed by hand.
const LETTERS = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ'
const DIGITS = '23456789'

/** 16 chars, always at least one letter and one digit (passes passwordSchema). */
export function generateTempPassword(): string {
  const all = LETTERS + DIGITS
  const chars = [LETTERS[randomInt(LETTERS.length)], DIGITS[randomInt(DIGITS.length)]]
  while (chars.length < 16) chars.push(all[randomInt(all.length)])
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

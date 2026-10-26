// lib/validation/settings.ts
//
// Built from the setting specs, not hand-written per key — so a new entry in
// SETTING_SPECS is validated here automatically, on the client and the server.
// Type-only import: this file is used by the client form.

import { z } from 'zod'
import type { SettingType } from '@/lib/settings'

// A blank value is always allowed: it means "fall back to env / default".
function valueSchema(type: SettingType): z.ZodType<string> {
  switch (type) {
    case 'int':
      return z.string().trim().regex(/^\d{0,9}$/, 'Must be a whole number, 0 or more')
    case 'bool':
      return z.enum(['true', 'false'])
    default:
      return z.string().trim().max(2000, 'At most 2000 characters')
  }
}

/** { key: string } for any subset of the declared keys; unknown keys are rejected. */
export function buildSettingsSchema(specs: Record<string, { type: SettingType }>) {
  const shape: Record<string, z.ZodOptional<z.ZodType<string>>> = {}
  for (const [key, spec] of Object.entries(specs)) shape[key] = valueSchema(spec.type).optional()
  return z.object(shape).strict()
}

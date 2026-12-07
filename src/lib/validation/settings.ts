// lib/validation/settings.ts
//
// Built from the setting specs, not hand-written per key — so a new entry in
// SETTING_SPECS is validated here automatically, on the client and the server.
// Type-only import: this file is used by the client form.

import { z } from 'zod'
import type { SettingType } from '@/lib/settings'

// A blank value is always allowed: it means "fall back to env / default".
type Bounds = { min?: number; max?: number }

function valueSchema(type: SettingType, { min, max }: Bounds = {}): z.ZodType<string> {
  switch (type) {
    case 'int': {
      const base = z.string().trim().regex(/^\d{0,9}$/, 'Must be a whole number, 0 or more')
      if (min === undefined && max === undefined) return base
      return base.refine(
        (v) => v === '' || ((min === undefined || Number(v) >= min) && (max === undefined || Number(v) <= max)),
        `Must be between ${min ?? 0} and ${max ?? 'any'}`
      )
    }
    case 'bool':
      return z.enum(['true', 'false'])
    default:
      return z.string().trim().max(2000, 'At most 2000 characters')
  }
}

/** { key: string } for any subset of the declared keys; unknown keys are rejected. */
export function buildSettingsSchema(specs: Record<string, { type: SettingType } & Bounds>) {
  const shape: Record<string, z.ZodOptional<z.ZodType<string>>> = {}
  for (const [key, spec] of Object.entries(specs)) shape[key] = valueSchema(spec.type, spec).optional()
  return z.object(shape).strict()
}

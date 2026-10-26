// lib/api.ts — small helpers shared by route handlers.

import { NextResponse } from 'next/server'
import type { z } from 'zod'
import { UserError } from '@/lib/users'

/** Parse a JSON body against a zod schema; on failure returns the 400 response. */
export async function parseBody<T extends z.ZodType>(
  req: Request,
  schema: T
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: NextResponse }> {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (parsed.success) return { ok: true, data: parsed.data }
  return {
    ok: false,
    response: NextResponse.json(
      { error: 'Invalid input', issues: parsed.error.flatten().fieldErrors },
      { status: 400 }
    ),
  }
}

/** Turn a UserError into its response; anything else is a real 500. */
export function handleUserError(err: unknown): NextResponse {
  if (err instanceof UserError) return NextResponse.json({ error: err.message }, { status: err.status })
  console.error('[api] unexpected error:', err)
  return NextResponse.json({ error: 'Something went wrong' }, { status: 500 })
}

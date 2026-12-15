// POST /api/wa/templates/sync — pull every template from Meta.
//
// Meta owns template status, so this is the only way to learn that a template
// was approved overnight, or paused this morning. It never overwrites a
// paramMap: that mapping is this app's and a sync only resizes it when the
// placeholder count changed at Meta.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { syncTemplates } from '@/lib/whatsapp/templates'
import { describeWaError, WaNotConfiguredError } from '@/lib/whatsapp/client'

/** A WABA with hundreds of templates is several paginated round trips. */
export const maxDuration = 120

export async function POST(req: Request) {
  const guard = await requirePermission('whatsapp.write')
  if (!guard.ok) return guard.response

  try {
    return NextResponse.json(await syncTemplates(guard.user.id, req))
  } catch (err) {
    // A credentials or network problem here is the user's to fix, and the
    // message from Meta is the most useful thing to show them.
    if (err instanceof WaNotConfiguredError) return NextResponse.json({ error: err.message }, { status: 400 })
    console.error('[wa-templates] sync failed:', err)
    return NextResponse.json({ error: `Could not sync with Meta: ${describeWaError(err)}` }, { status: 502 })
  }
}

// GET /api/t/o/[token] — the open-tracking pixel. Public, no session.
//
// Two rules, in this order of importance:
//   1. An email client must never get an error from here. Whatever goes wrong
//      internally, an unrecognised-but-well-formed hit still gets the GIF, and a
//      slow database is abandoned after a short wait rather than holding the
//      image up.
//   2. A token that matches no message is a clean 404 with no body, not a GIF
//      and not a stack trace.
//
// What a hit means is deliberately modest: Apple Mail Privacy Protection fetches
// every image on delivery (inflating opens) and clients that block images never
// fetch it (deflating them). See the campaign stats screen.

import { recordOpen } from '@/lib/tracking/service'

// 1×1 transparent GIF.
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

const HEADERS = {
  'Content-Type': 'image/gif',
  'Content-Length': String(PIXEL.length),
  // A cached pixel is an uncounted open.
  'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}

/** How long a hit may wait on the database before we answer anyway. */
const DB_WAIT_MS = 1500

const NOT_FOUND = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params
    const timedOut = Symbol('timeout')
    const found = await Promise.race([
      recordOpen(token),
      new Promise<typeof timedOut>((resolve) => setTimeout(() => resolve(timedOut), DB_WAIT_MS)),
    ])
    if (found === false) return NOT_FOUND()
  } catch (err) {
    console.error('[tracking] open not recorded:', err instanceof Error ? err.message : err)
  }
  return new Response(PIXEL, { status: 200, headers: HEADERS })
}

/** Link scanners often HEAD first. Answer like GET but never count it. */
export async function HEAD() {
  return new Response(null, { status: 200, headers: HEADERS })
}

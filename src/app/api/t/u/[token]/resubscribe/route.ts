// POST /api/t/u/[token]/resubscribe — undo a mistaken unsubscribe. Public.
// Only ever removes an UNSUBSCRIBED suppression; see resubscribe() in the service.

import { resubscribe } from '@/lib/tracking/service'

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params
    const state = await resubscribe(token, req)
    if (!state) {
      return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
    }
    return new Response(null, { status: 303, headers: { Location: `/u/${token}`, 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[unsubscribe] resubscribe failed:', err instanceof Error ? err.message : err)
    return new Response('Temporarily unavailable', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }
}

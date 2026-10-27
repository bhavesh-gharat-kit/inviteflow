// /api/t/u/[token] — the unsubscribe endpoint behind the List-Unsubscribe header.
// Public, no session: a mail provider's servers call this, not a signed-in user.
//
//   POST  RFC 8058 one-click. The provider sends `List-Unsubscribe=One-Click`.
//         Suppresses the address and answers 200 — providers treat any non-2xx
//         as a failed unsubscribe.
//   POST  from the /u/[token] page (form field `confirm`) — same effect, then
//         303 back to the page so a refresh does not re-submit.
//   GET   a human who followed the header link: send them to the page.
//
// The body is only used to tell the two POSTs apart. The action is gated by the
// token alone, which is the whole point of a one-click link.

import { unsubscribe } from '@/lib/tracking/service'

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params
    // Read as text and look for the field ourselves: a mail provider's POST may
    // carry any content type, and a body we cannot parse must not decide the outcome.
    const body = await req.text().catch(() => '')
    const fromPage = /(^|&)confirm=/.test(body)

    const state = await unsubscribe(token, req)
    if (!state) return text('Not found', 404)

    if (fromPage) {
      return new Response(null, { status: 303, headers: { Location: `/u/${token}`, 'Cache-Control': 'no-store' } })
    }
    return text('Unsubscribed', 200)
  } catch (err) {
    console.error('[unsubscribe] failed:', err instanceof Error ? err.message : err)
    return text('Temporarily unavailable', 503)
  }
}

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return new Response(null, { status: 303, headers: { Location: `/u/${encodeURIComponent(token)}`, 'Cache-Control': 'no-store' } })
}

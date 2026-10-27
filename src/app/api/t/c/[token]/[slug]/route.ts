// GET /api/t/c/[token]/[slug] — click tracking. Public, no session.
//
// The destination is NEVER taken from the request. The route resolves
// (token -> message -> campaign) and (campaign, slug -> TrackedLink) and
// redirects to the URL that was stored in that row when the email was rendered.
// There is no `?url=` parameter, no fallback to one, and a slug from another
// campaign resolves to nothing, so this cannot be used as an open redirect.

import { recordClick } from '@/lib/tracking/service'

const NOT_FOUND = () =>
  new Response('Link not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })

export async function GET(req: Request, { params }: { params: Promise<{ token: string; slug: string }> }) {
  let destination: string | null
  try {
    const { token, slug } = await params
    destination = await recordClick(token, slug, req.headers.get('user-agent'))
  } catch (err) {
    console.error('[tracking] click lookup failed:', err instanceof Error ? err.message : err)
    return new Response('Temporarily unavailable — please try the link again in a moment.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '30' },
    })
  }
  if (!destination) return NOT_FOUND()

  return new Response(null, {
    status: 302,
    headers: {
      Location: destination,
      // A cached 302 would skip the next click's count.
      'Cache-Control': 'private, no-store, max-age=0',
      // The destination site should not learn the tracking URL.
      'Referrer-Policy': 'no-referrer',
    },
  })
}

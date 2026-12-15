// GET|POST /api/webhooks/whatsapp — Meta's callback endpoint.
//
// Public by necessity: Meta will not sign in. What stands in for authentication
// is the HMAC on every POST (X-Hub-Signature-256, verified against the app
// secret over the RAW body) and the verify token on the one-time GET
// handshake. Both are in lib/whatsapp/webhook.ts, and both refuse rather than
// fall back when the secret is unset — this endpoint can mark messages
// delivered and opt phone numbers out, so an unverified call is not a thing to
// be lenient about.
//
// Subscribe it in Meta → WhatsApp → Configuration:
//
//   Callback URL   https://<your-host>/api/webhooks/whatsapp
//   Verify token   the waWebhookVerifyToken setting
//   Fields         messages          (this carries BOTH statuses and inbound)
//
// Answering is a race: Meta waits a few seconds and retries the whole batch on
// anything that is not a 200. So the work is done inline (it is a handful of
// indexed writes) and the handler returns 200 for everything it could parse —
// including a batch it understood nothing in, because retrying that forever
// helps nobody. The one non-200 is a failed signature check.

import { NextResponse } from 'next/server'
import { describeWebhook, handleWebhook, verifyHandshake, verifySignature, webhookSecrets } from '@/lib/whatsapp/webhook'

// Nothing here is cacheable, and nothing has to say so: a route handler that
// reads the raw request body is dynamic by construction, and with
// cacheComponents on, `export const dynamic` is rejected outright.

/** The one-time subscription handshake. */
export async function GET(req: Request): Promise<NextResponse | Response> {
  const { verifyToken } = await webhookSecrets()
  const result = verifyHandshake(new URL(req.url).searchParams, verifyToken)

  if (!result.ok) {
    console.warn(`[wa-webhook] handshake refused: ${result.reason}`)
    return NextResponse.json({ error: result.reason }, { status: result.status })
  }

  console.info('[wa-webhook] subscription handshake verified')
  // Meta expects the challenge as a bare body, not JSON.
  return new Response(result.challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } })
}

export async function POST(req: Request): Promise<NextResponse> {
  // text(), not json(): the signature covers the exact bytes Meta sent, and
  // re-serialising parsed JSON changes key order and whitespace, after which
  // the HMAC can never match.
  const raw = await req.text()

  const { appSecret } = await webhookSecrets()
  const verified = verifySignature(raw, req.headers.get('x-hub-signature-256'), appSecret)
  if (!verified.ok) {
    console.warn(`[wa-webhook] rejected a callback: ${verified.reason}`)
    return NextResponse.json({ error: verified.reason }, { status: verified.status })
  }

  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    // Signed by Meta but not JSON: nothing to do, and a retry would not help.
    console.error('[wa-webhook] a signed callback was not valid JSON')
    return NextResponse.json({ ok: true, ignored: 'unparseable' })
  }

  try {
    const report = await handleWebhook(payload)
    if (report.statuses > 0 || report.inbound > 0) console.info(`[wa-webhook] ${describeWebhook(report)}`)
    return NextResponse.json({ ok: true, ...report })
  } catch (err) {
    // A 500 here makes Meta retry the batch, which is the right outcome for a
    // database that is briefly down — the events are not lost.
    console.error('[wa-webhook] handling failed:', err)
    return NextResponse.json({ error: 'Webhook handling failed' }, { status: 500 })
  }
}

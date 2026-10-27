// GET /u/[token] — the public unsubscribe page. No login, no dashboard chrome.
//
// A route handler returning HTML, not a React page, for three reasons:
//   • an unknown token must be a real 404. A page here is partially prerendered
//     and its status is fixed at 200 once the shell streams, so notFound() would
//     produce a "soft 404";
//   • it must work for a client that runs no JavaScript (link scanners);
//   • it is security-relevant and tiny: a nonce-only CSP and no framework runtime.
//
// Opening the link IS the unsubscribe (one click from the email): a small script
// POSTs for you as the page loads. It is a POST from the page rather than a side
// effect of this GET on purpose — mail-security scanners and link prefetchers
// fetch every URL in a message, and an unsubscribe triggered by a GET would
// silently opt out people who never clicked. A scanner that does not run scripts
// sees only a button. A mistaken click is undone with "Resubscribe".

import { randomBytes } from 'node:crypto'
import { getUnsubscribeState, type UnsubscribeState } from '@/lib/tracking/service'
import { isTokenShape } from '@/lib/tracking/tokens'

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

const STYLE = `
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8fafc;color:#0f172a;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:24px;box-sizing:border-box}
main{width:100%;max-width:28rem;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:28px 24px;text-align:center;box-shadow:0 1px 2px rgba(0,0,0,.04)}
h1{font-size:1.15rem;margin:0 0 4px}
p{margin:8px 0;color:#334155;font-size:.95rem}.sub{color:#64748b;font-size:.85rem}
hr{border:0;border-top:1px solid #f1f5f9;margin:20px 0 14px}
button{font:inherit;font-weight:500;border-radius:8px;padding:8px 16px;cursor:pointer;border:1px solid #cbd5e1;background:#fff;color:#334155}
button.primary{background:#4f46e5;border-color:#4f46e5;color:#fff}`

function render(opts: { status: number; title: string; body: string; script?: string }): Response {
  const nonce = randomBytes(16).toString('base64')
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(opts.title)}</title><style nonce="${nonce}">${STYLE}</style></head><body><main>${opts.body}</main>${opts.script ? `<script nonce="${nonce}">${opts.script}</script>` : ''}</body></html>`
  return new Response(html, {
    status: opts.status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store, max-age=0',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    },
  })
}

const notFound = () =>
  render({
    status: 404,
    title: 'Link not found',
    body: `<h1>This link isn&rsquo;t valid</h1><p>It may have been mistyped or copied incompletely. Use the unsubscribe link in the email itself.</p>`,
  })

function page(token: string, state: UnsubscribeState): Response {
  const email = esc(state.maskedEmail)
  const action = `/api/t/u/${token}`

  if (!state.used) {
    // First visit from the email: do it now. The button is the no-script path.
    return render({
      status: 200,
      title: 'Unsubscribe',
      body:
        `<div id="working"><h1>Unsubscribing&hellip;</h1><p class="sub">${email}</p></div>` +
        `<form id="manual" method="post" action="${action}"><input type="hidden" name="confirm" value="1">` +
        `<p>To stop emails to <strong>${email}</strong>, press the button.</p><button class="primary" type="submit">Unsubscribe</button></form>`,
      // With scripting on, show the progress text and hide the button; fall back to the button on failure.
      script:
        `var w=document.getElementById('working'),m=document.getElementById('manual');m.style.display='none';` +
        `function fail(){w.innerHTML='<h1>Something went wrong</h1><p class="sub">We couldn\\u2019t finish automatically.</p>';m.style.display='block'}` +
        `fetch(${JSON.stringify(action)},{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'List-Unsubscribe=One-Click'})` +
        `.then(function(r){r.ok?location.reload():fail()}).catch(fail)`,
    })
  }

  if (state.suppressed) {
    return render({
      status: 200,
      title: 'Unsubscribed',
      body:
        `<h1>You&rsquo;ve been unsubscribed</h1><p class="sub">सदस्यता समाप्त कर दी गई है</p>` +
        `<p><strong>${email}</strong> will not receive any more emails from us.</p><hr>` +
        `<form method="post" action="${action}/resubscribe"><p class="sub">Clicked by mistake?</p><button type="submit">Resubscribe</button></form>`,
    })
  }

  return render({
    status: 200,
    title: 'Subscribed',
    body:
      `<h1>You&rsquo;re subscribed</h1><p><strong>${email}</strong> will keep receiving our emails.</p><hr>` +
      `<form method="post" action="${action}"><input type="hidden" name="confirm" value="1"><button type="submit">Unsubscribe instead</button></form>`,
  })
}

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params
    if (!isTokenShape(token)) return notFound()
    const state = await getUnsubscribeState(token)
    return state ? page(token, state) : notFound()
  } catch (err) {
    console.error('[unsubscribe] page failed:', err instanceof Error ? err.message : err)
    return render({ status: 503, title: 'Try again', body: '<h1>Temporarily unavailable</h1><p>Please reload this page in a moment.</p>' })
  }
}
